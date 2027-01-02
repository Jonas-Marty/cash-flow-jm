// Server-only: the tools that change or remove what exists.
//
// Each one is a plan (what it would do, checked against the user's data) and an apply. Over
// MCP both run in one call. The chat shows the plan on a card first, and only the user's
// press applies it (chatTools.server.ts). Every query names the user.

import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { TablesUpdate } from "@/integrations/supabase/types";
import type { ChangeItem, ChangeWarning, FieldChange } from "@/lib/ai/chatActions";
import { ruleChange, unknownPlaceholders } from "@/lib/mcpRule";
import { toISODate } from "@/lib/recurrence";
import { normalizeTransactionInput, transactionInputSchema } from "@/lib/transactionSchema";
import { repaidAmounts } from "./mcpRepayments.server";
import {
  DATE,
  ENTRY_PROPERTIES,
  must,
  ownAccounts,
  ownCategories,
  ownNames,
  pick,
  recordWrite,
  text,
  ToolError,
  UUID,
  type Args,
  type McpTool,
  type PlannedChange,
  type ToolCaller,
} from "./mcpShared.server";
import { bookTransaction } from "./transactions.server";

const WARNINGS: Record<ChangeWarning, string> = {
  no_undo: "This cannot be undone in the app. Keep the old values shown here.",
  unlinks_repayments: "Repayment links of these entries are gone.",
  on_statement: "An imported statement line is matched to it; the two may no longer agree.",
  due_again: "It was a payment of a recurring rule, which is due again now.",
  whole_split: "It is a split purchase: all its parts are affected.",
  loses_category: "Transactions in it have no category afterwards.",
};

export const ASK = "Risky: tell the user exactly what this affects and get a clear yes first.";

/** A tool made of a plan; running it carries the plan out and records it. */
export function changeTool(
  tool: Omit<McpTool, "run" | "plan" | "risky"> & {
    plan: (args: Args, caller: ToolCaller) => Promise<PlannedChange>;
  },
): McpTool {
  return {
    ...tool,
    risky: true,
    run: async (args, caller) => {
      const plan = await tool.plan(args, caller);
      return {
        status: "done",
        ...(await applyPlan(tool.name, plan, caller)),
        entries: plan.items,
        ...(plan.warnings.length && { warnings: plan.warnings.map((w) => WARNINGS[w]) }),
      };
    },
  };
}

export async function applyPlan(
  tool: string,
  plan: PlannedChange,
  caller: ToolCaller,
  extra?: Record<string, string>,
) {
  const result = await plan.apply();
  await Promise.all(plan.rowIds.map((id) => recordWrite(caller, tool, plan.table, id, extra)));
  return result ?? {};
}

/** Like must(), but a rule of the database is something the agent can act on. */
export function saved<
  R extends { data: unknown; error: { message: string; code?: string } | null },
>(result: R): NonNullable<R["data"]> {
  // P0001: raised by our own triggers and functions.
  if (result.error?.code === "P0001") throw new ToolError(`Not saved: ${result.error.message}`);
  return must(result);
}

export const cents = (n: number) => Math.round(n * 100) / 100;
export const has = (a: Args, key: string) => a[key] !== undefined;
/** A property that `null` empties. */
export const clearable = (schema: Record<string, unknown>) => ({
  ...schema,
  type: [schema.type, "null"],
  description: [schema.description, "null empties it."].filter(Boolean).join(" "),
});
export const IDS = { type: "array", minItems: 1, maxItems: 50, items: UUID };

// ───────── Booked and pending entries ─────────

const ENTRY_COLUMNS =
  "id, type, amount, occurred_on, source_account_id, destination_account_id, destination_amount, category_id, description, note, is_reimbursable, reimbursable_counterparty";
const TX_COLUMNS = `${ENTRY_COLUMNS}, reimbursable_status, reimbursable_reason, split_group_id, fee_transaction_id, recurring_rule_id, latitude, longitude, location_accuracy_m, location_label, location_source`;
const PENDING_COLUMNS = `${ENTRY_COLUMNS}, status, latitude, longitude, location_accuracy_m, location_label, location_source`;

interface EntryRow {
  id: string;
  type: "expense" | "income" | "transfer";
  amount: number;
  occurred_on: string;
  source_account_id: string;
  destination_account_id: string | null;
  destination_amount: number | null;
  category_id: string | null;
  description: string | null;
  note: string | null;
  is_reimbursable: boolean;
  reimbursable_counterparty: string | null;
}

export async function bookedRows(userId: string, ids: string[]) {
  const rows = must(
    await supabaseAdmin.from("transactions").select(TX_COLUMNS).eq("user_id", userId).in("id", ids),
  );
  const missing = ids.filter((id) => !rows.some((r) => r.id === id));
  if (missing.length) {
    throw new ToolError(
      `No booked entry with the id ${missing.join(", ")}. Entries in Pending have their own tools.`,
    );
  }
  return rows;
}

async function pendingRows(userId: string, ids: string[]) {
  const rows = must(
    await supabaseAdmin
      .from("pending_transactions")
      .select(PENDING_COLUMNS)
      .eq("user_id", userId)
      .eq("status", "pending")
      .in("id", ids),
  );
  const missing = ids.filter((id) => !rows.some((r) => r.id === id));
  if (missing.length) throw new ToolError(`Not waiting in Pending: ${missing.join(", ")}`);
  return rows;
}

/** Accounts and categories of the user, to check a change and to describe entries. */
export async function loadBook(userId: string) {
  const [accounts, categories] = await Promise.all([ownAccounts(userId), ownCategories(userId)]);
  const names = new Map([...accounts, ...categories].map((r) => [r.id, r.name]));
  const currency = (accountId: string | null) =>
    accounts.find((a) => a.id === accountId)?.currency_code ?? "";
  const money = (amount: number, accountId: string | null) =>
    `${currency(accountId)} ${Number(amount).toFixed(2)}`.trim();
  return {
    accounts,
    categories,
    currency,
    money,
    name: (id: string | null) => (id ? (names.get(id) ?? null) : null),
    describe: (r: EntryRow, changes?: FieldChange[]): ChangeItem => ({
      title: r.description ?? "",
      details: [
        r.occurred_on,
        `${r.type === "expense" ? "−" : r.type === "income" ? "+" : ""}${money(r.amount, r.source_account_id)}`,
        [r.source_account_id, r.destination_account_id]
          .filter(Boolean)
          .map((id) => names.get(id!) ?? "?")
          .join(" → "),
        r.category_id && names.get(r.category_id),
        r.note,
        r.is_reimbursable && r.reimbursable_counterparty,
      ].filter((x): x is string => !!x),
      ...(changes && { changes }),
    }),
  };
}
type Book = Awaited<ReturnType<typeof loadBook>>;

const ENTRY_CHANGES = {
  amount: ENTRY_PROPERTIES.amount,
  date: DATE,
  account: ENTRY_PROPERTIES.account,
  to_account: ENTRY_PROPERTIES.to_account,
  received_amount: clearable(ENTRY_PROPERTIES.received_amount),
  category: clearable(ENTRY_PROPERTIES.category),
  description: { type: "string", minLength: 1, maxLength: 500 },
  note: clearable({
    ...ENTRY_PROPERTIES.note,
    description: "Replaces the whole note, including the #tags in it: repeat what should stay.",
  }),
  reimbursable: {
    type: "boolean",
    description: "Expenses only: whether others will pay some or all of it back.",
  },
  person: clearable(ENTRY_PROPERTIES.person),
};

/** Checks the wanted changes against the entry as it is, and says what differs. */
function patchEntry(row: EntryRow, a: Args, book: Book) {
  const transfer = row.type === "transfer";
  if (!transfer && (has(a, "to_account") || has(a, "received_amount"))) {
    throw new ToolError("to_account and received_amount are for transfers only");
  }
  if (transfer && (has(a, "category") || has(a, "reimbursable"))) {
    throw new ToolError("A transfer has no category and is never reimbursable");
  }
  if (a.reimbursable === true && row.type !== "expense") {
    throw new ToolError("reimbursable is for expenses");
  }
  const open = book.accounts.filter((r) => !r.archived);
  const account = (key: string, current: string | null) =>
    has(a, key) ? pick(open, text(a[key]) ?? "", "open account").id : current;
  const from = account("account", row.source_account_id)!;
  const to = account("to_account", row.destination_account_id);
  const amount = has(a, "amount") ? Number(a.amount) : Number(row.amount);
  const oldReceived = row.destination_amount == null ? null : Number(row.destination_amount);
  const received = has(a, "received_amount") ? (a.received_amount as number | null) : oldReceived;
  if (transfer) {
    if (book.currency(from) !== book.currency(to) && received == null) {
      throw new ToolError(`Give received_amount, in ${book.currency(to)}`);
    }
    const moved = amount !== Number(row.amount) || from !== row.source_account_id;
    if (
      received != null &&
      !has(a, "received_amount") &&
      (moved || to !== row.destination_account_id)
    ) {
      throw new ToolError(
        `${book.money(received, to)} arrived with this transfer. Give received_amount too, or null if the full amount arrives.`,
      );
    }
  }
  const category = !has(a, "category")
    ? row.category_id
    : a.category === null
      ? null
      : pick(
          book.categories.filter((c) => !c.archived && !c.closed_at),
          text(a.category) ?? "",
          "open category",
        ).id;
  const reimbursable = has(a, "reimbursable") ? a.reimbursable === true : row.is_reimbursable;
  if (text(a.person) && !reimbursable) throw new ToolError("person goes with reimbursable");

  const parsed = transactionInputSchema.safeParse({
    type: row.type,
    amount,
    occurred_on: has(a, "date") ? a.date : row.occurred_on,
    source_account_id: from,
    destination_account_id: to,
    destination_amount: received,
    category_id: category,
    description: has(a, "description") ? a.description : row.description,
    note: has(a, "note") ? a.note : row.note,
  });
  if (!parsed.success) throw new ToolError(parsed.error.issues.map((i) => i.message).join("; "));
  const next = {
    ...normalizeTransactionInput(parsed.data),
    is_reimbursable: reimbursable,
    reimbursable_counterparty: !reimbursable
      ? null
      : has(a, "person")
        ? (text(a.person) ?? null)
        : row.reimbursable_counterparty,
  };

  const changes: FieldChange[] = [];
  const columns: Partial<typeof next> = {};
  const compare = (
    column: keyof typeof next,
    field: string,
    show: (v: never) => string | null = (v) => (v == null ? null : String(v)),
  ) => {
    const old = row[column];
    const now = next[column];
    const same =
      typeof now === "number" && old != null ? cents(Number(old)) === now : (old ?? null) === now;
    if (same) return;
    Object.assign(columns, { [column]: now });
    changes.push({ field, from: show(old as never), to: show(now as never) });
  };
  compare("amount", "amount", (v: number) => book.money(v, from));
  compare("occurred_on", "date");
  compare("source_account_id", "account", book.name);
  compare("destination_account_id", "to_account", book.name);
  compare("destination_amount", "received_amount", (v: number | null) =>
    v == null ? null : book.money(v, to),
  );
  compare("category_id", "category", book.name);
  compare("description", "description");
  compare("note", "note");
  compare("is_reimbursable", "reimbursable", (v: boolean) => (v ? "yes" : "no"));
  compare("reimbursable_counterparty", "person");
  if (!changes.length)
    throw new ToolError("Nothing would change: the entry already looks like that");
  return { columns, changes, next };
}

interface Link {
  id: string;
  amount: number;
  original_transaction_id: string;
  settling_transaction_id: string;
}

/** Repayment links from and to these entries. */
async function linksOf(userId: string, ids: string[]): Promise<Link[]> {
  const list = ids.join(",");
  return must(
    await supabaseAdmin
      .from("transaction_reimbursements")
      .select("id, amount, original_transaction_id, settling_transaction_id")
      .eq("user_id", userId)
      .or(`original_transaction_id.in.(${list}),settling_transaction_id.in.(${list})`),
  );
}

async function onStatement(userId: string, ids: string[]): Promise<boolean> {
  const { count, error } = await supabaseAdmin
    .from("statement_import_lines")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .in("matched_transaction_id", ids);
  if (error) throw new Error(error.message);
  return (count ?? 0) > 0;
}

async function planUpdate(a: Args, { userId }: ToolCaller): Promise<PlannedChange> {
  const id = String(a.transaction_id);
  const [[row], book, links, matched] = await Promise.all([
    bookedRows(userId, [id]),
    loadBook(userId),
    linksOf(userId, [id]),
    onStatement(userId, [id]),
  ]);
  const { columns, changes, next } = patchEntry(row, a, book);
  const asExpense = links.filter((l) => l.original_transaction_id === id);
  const asPayment = links.filter((l) => l.settling_transaction_id === id);
  const sum = (ls: Link[]) => cents(ls.reduce((s, l) => s + Number(l.amount), 0));

  if (
    links.length &&
    book.currency(next.source_account_id) !== book.currency(row.source_account_id)
  ) {
    throw new ToolError(
      "It is linked to a repayment, so its account must keep the currency. Remove the links with unlink_repayments first.",
    );
  }
  if (columns.is_reimbursable === false) {
    if (asExpense.length) {
      throw new ToolError("Repayments are linked to it. Remove them with unlink_repayments first.");
    }
    if (row.reimbursable_status === "written_off") {
      throw new ToolError("It was written off; the user has to reopen it in the app first.");
    }
  }
  if (next.amount < sum(asExpense)) {
    throw new ToolError(`${sum(asExpense).toFixed(2)} of it is repaid already; it cannot be less.`);
  }
  // The one expense it repays follows the amount, as it does in the form.
  let linkAmount: number | null = null;
  if (columns.amount != null && asPayment.length === 1) {
    const expenseId = asPayment[0].original_transaction_id;
    const [[expense], repaid] = await Promise.all([
      bookedRows(userId, [expenseId]),
      repaidAmounts(userId, [expenseId]),
    ]);
    const others = (repaid.get(expenseId) ?? 0) - Number(asPayment[0].amount);
    linkAmount = cents(Math.min(columns.amount, Number(expense.amount) - others));
  } else if (next.amount < sum(asPayment)) {
    throw new ToolError(
      "It repays several expenses with more than this amount. Remove links with unlink_repayments first.",
    );
  }

  const whole = !!row.split_group_id && !!(columns.occurred_on || columns.source_account_id);
  const moves = columns.amount != null || columns.occurred_on || columns.source_account_id;
  const warnings: ChangeWarning[] = [];
  if (whole) warnings.push("whole_split");
  if (matched && moves) warnings.push("on_statement");
  return {
    items: [book.describe(row, changes)],
    warnings,
    table: "transactions",
    rowIds: [id],
    apply: async () => {
      const setLink = async () => {
        if (linkAmount == null || linkAmount === Number(asPayment[0].amount)) return;
        saved(
          await supabaseAdmin
            .from("transaction_reimbursements")
            .update({ amount: linkAmount })
            .match({ id: asPayment[0].id, user_id: userId }),
        );
      };
      // A link can never be more than the payment: it shrinks before it and grows after it.
      const shrinks = linkAmount != null && linkAmount < Number(asPayment[0].amount);
      if (shrinks) await setLink();
      const { occurred_on, source_account_id, ...own } = columns;
      const shared = {
        ...(occurred_on && { occurred_on }),
        ...(source_account_id && { source_account_id }),
      };
      if (whole) {
        // All parts of a split share date and account; one statement keeps them equal.
        saved(
          await supabaseAdmin
            .from("transactions")
            .update(shared)
            .match({ split_group_id: row.split_group_id!, user_id: userId }),
        );
      }
      const rest = whole ? own : columns;
      if (Object.keys(rest).length) {
        saved(await supabaseAdmin.from("transactions").update(rest).match({ id, user_id: userId }));
      }
      if (row.fee_transaction_id && Object.keys(shared).length) {
        saved(
          await supabaseAdmin
            .from("transactions")
            .update(shared)
            .match({ id: row.fee_transaction_id, user_id: userId }),
        );
      }
      if (!shrinks) await setLink();
    },
  };
}

async function planDelete(a: Args, { userId }: ToolCaller): Promise<PlannedChange> {
  const wanted = [...new Set(a.transaction_ids as string[])];
  let rows = await bookedRows(userId, wanted);
  const groups = [...new Set(rows.flatMap((r) => r.split_group_id ?? []))];
  const warnings: ChangeWarning[] = ["no_undo"];
  if (groups.length) {
    if (a.whole_split !== true) {
      throw new ToolError(
        "Nothing was deleted. Some of these are parts of a split purchase. Repeat with whole_split true to delete all parts of it; to change one part, use update_transaction.",
      );
    }
    const parts = must(
      await supabaseAdmin
        .from("transactions")
        .select(TX_COLUMNS)
        .eq("user_id", userId)
        .in("split_group_id", groups),
    );
    rows = [...rows.filter((r) => !r.split_group_id), ...parts];
    warnings.push("whole_split");
  }
  const ids = rows.map((r) => r.id);
  const [book, links, matched] = await Promise.all([
    loadBook(userId),
    linksOf(userId, ids),
    onStatement(userId, ids),
  ]);
  if (links.length) warnings.push("unlinks_repayments");
  if (matched) warnings.push("on_statement");
  if (rows.some((r) => r.recurring_rule_id)) warnings.push("due_again");
  return {
    items: rows.map((r) => book.describe(r)),
    warnings,
    table: "transactions",
    rowIds: ids,
    apply: async () => {
      const gone = saved(
        await supabaseAdmin
          .from("transactions")
          .delete()
          .eq("user_id", userId)
          .in("id", ids)
          .select("id"),
      );
      return { deleted: gone.length };
    },
  };
}

async function planSplit(a: Args, { userId }: ToolCaller): Promise<PlannedChange> {
  const id = String(a.transaction_id);
  const [[row], book, links] = await Promise.all([
    bookedRows(userId, [id]),
    loadBook(userId),
    linksOf(userId, [id]),
  ]);
  if (row.type === "transfer") throw new ToolError("A transfer cannot be split");
  if (row.split_group_id) {
    throw new ToolError("It is split already. Change its parts with update_transaction.");
  }
  if (links.length) {
    throw new ToolError("It is linked to a repayment. Remove that with unlink_repayments first.");
  }
  const open = book.categories.filter((c) => !c.archived && !c.closed_at);
  const parts = (a.parts as Args[]).map((p, i) => {
    const reimbursable = p.reimbursable === true;
    if (reimbursable && row.type !== "expense") {
      throw new ToolError("reimbursable is for expenses");
    }
    if (text(p.person) && !reimbursable) throw new ToolError("person goes with reimbursable");
    return {
      id: i === 0 ? row.id : null,
      amount: cents(Number(p.amount)),
      description: text(p.description) ?? row.description,
      note: row.note,
      category_id: text(p.category)
        ? pick(open, text(p.category)!, "open category").id
        : row.category_id,
      is_reimbursable: reimbursable,
      reimbursable_counterparty: reimbursable ? (text(p.person) ?? null) : null,
      reimbursable_reason: null,
    };
  });
  const total = cents(parts.reduce((s, p) => s + p.amount, 0));
  if (total !== cents(Number(row.amount))) {
    throw new ToolError(
      `The parts add up to ${total.toFixed(2)}, the entry is ${Number(row.amount).toFixed(2)}`,
    );
  }
  return {
    items: [
      book.describe(
        row,
        parts.map((p) => ({
          field: "part",
          from: null,
          to: [
            book.money(p.amount, row.source_account_id),
            p.description,
            book.name(p.category_id),
            p.reimbursable_counterparty,
          ]
            .filter(Boolean)
            .join(" · "),
        })),
      ),
    ],
    warnings: [],
    table: "transactions",
    rowIds: [id],
    apply: async () => {
      const ids = saved(
        await supabaseAdmin.rpc("save_split_group_for_user", {
          p_user_id: userId,
          p_group_id: crypto.randomUUID(),
          p_occurred_on: row.occurred_on,
          p_type: row.type,
          p_source_account_id: row.source_account_id,
          p_slices: parts,
          p_location: {
            latitude: row.latitude,
            longitude: row.longitude,
            location_accuracy_m: row.location_accuracy_m,
            location_label: row.location_label,
            location_source: row.location_source,
          },
        }),
      );
      return { part_ids: ids };
    },
  };
}

async function planUnlink(a: Args, { userId }: ToolCaller): Promise<PlannedChange> {
  const expenseId = String(a.expense_id);
  const wanted = [...new Set(a.income_ids as string[])];
  const [book, links, waiting] = await Promise.all([
    loadBook(userId),
    linksOf(userId, [expenseId]),
    supabaseAdmin
      .from("pending_transactions")
      .select(ENTRY_COLUMNS)
      .eq("user_id", userId)
      .eq("status", "pending")
      .in("id", wanted)
      .or(`repays_transaction_id.eq.${expenseId},repays_pending_id.eq.${expenseId}`)
      .then(must),
  ]);
  const gone = links.filter(
    (l) => l.original_transaction_id === expenseId && wanted.includes(l.settling_transaction_id),
  );
  const found = new Set([
    ...gone.map((l) => l.settling_transaction_id),
    ...waiting.map((r) => r.id),
  ]);
  const missing = wanted.filter((id) => !found.has(id));
  if (missing.length) {
    throw new ToolError(`Nothing was changed. Not linked to this expense: ${missing.join(", ")}`);
  }
  const booked = gone.length
    ? await bookedRows(
        userId,
        gone.map((l) => l.settling_transaction_id),
      )
    : [];
  return {
    items: [...booked, ...waiting].map((r) => book.describe(r)),
    warnings: [],
    table: gone.length ? "transactions" : "pending_transactions",
    rowIds: [expenseId],
    apply: async () => {
      if (gone.length) {
        saved(
          await supabaseAdmin
            .from("transaction_reimbursements")
            .delete()
            .eq("user_id", userId)
            .in(
              "id",
              gone.map((l) => l.id),
            ),
        );
      }
      if (waiting.length) {
        saved(
          await supabaseAdmin
            .from("pending_transactions")
            .update({ repays_transaction_id: null, repays_pending_id: null })
            .eq("user_id", userId)
            .eq("status", "pending")
            .in(
              "id",
              waiting.map((r) => r.id),
            ),
        );
      }
      return { unlinked: wanted.length };
    },
  };
}

async function planUpdatePending(a: Args, { userId }: ToolCaller): Promise<PlannedChange> {
  const id = String(a.pending_id);
  const [[row], book] = await Promise.all([pendingRows(userId, [id]), loadBook(userId)]);
  const { columns, changes } = patchEntry(row, a, book);
  if (columns.is_reimbursable === false) {
    const waiting = must(
      await supabaseAdmin
        .from("pending_transactions")
        .select("id")
        .match({ user_id: userId, repays_pending_id: id, status: "pending" }),
    );
    if (waiting.length) {
      throw new ToolError("Entries in Pending repay it. Remove that with unlink_repayments first.");
    }
  }
  return {
    items: [book.describe(row, changes)],
    warnings: [],
    table: "pending_transactions",
    rowIds: [id],
    apply: async () => {
      const rows = saved(
        await supabaseAdmin
          .from("pending_transactions")
          .update(columns)
          .match({ id, user_id: userId, status: "pending" })
          .select("id"),
      );
      if (!rows.length) throw new ToolError("It no longer waits in Pending");
    },
  };
}

async function planReject(a: Args, { userId }: ToolCaller): Promise<PlannedChange> {
  const ids = [...new Set(a.pending_ids as string[])];
  const [rows, book] = await Promise.all([pendingRows(userId, ids), loadBook(userId)]);
  return {
    items: rows.map((r) => book.describe(r)),
    warnings: [],
    table: "pending_transactions",
    rowIds: ids,
    apply: async () => {
      saved(
        await supabaseAdmin
          .from("pending_transactions")
          .update({
            status: "rejected",
            rejected_at: new Date().toISOString(),
            reject_reason: text(a.reason) ?? null,
          })
          .eq("user_id", userId)
          .eq("status", "pending")
          .in("id", ids),
      );
      return { note: "The user can restore them under Pending." };
    },
  };
}

async function planConfirm(a: Args, { userId }: ToolCaller): Promise<PlannedChange> {
  const ids = [...new Set(a.pending_ids as string[])];
  const [rows, book] = await Promise.all([pendingRows(userId, ids), loadBook(userId)]);
  return {
    items: rows.map((r) => book.describe(r)),
    warnings: [],
    table: "pending_transactions",
    rowIds: ids,
    apply: async () => {
      const results = [];
      for (const { id, status: _status, ...entry } of rows) {
        const booked = await bookTransaction(userId, { ...entry, id: crypto.randomUUID() });
        if (!booked.ok) {
          results.push({ id, error: booked.error });
          continue;
        }
        // In one step with the status: the database links repayments when both are set.
        const { data: confirmed, error } = await supabaseAdmin
          .from("pending_transactions")
          .update({
            status: "confirmed",
            confirmed_transaction_id: booked.data.id,
            confirmed_at: new Date().toISOString(),
          })
          .match({ id, user_id: userId, status: "pending" })
          .select("id");
        if (error || !confirmed.length) {
          // The user was faster: theirs stays, this one goes again.
          must(
            await supabaseAdmin
              .from("transactions")
              .delete()
              .match({ id: booked.data.id, user_id: userId })
              .select("id"),
          );
          results.push({ id, error: "It no longer waits in Pending" });
          continue;
        }
        results.push({ id, transaction_id: booked.data.id });
      }
      return { results };
    },
  };
}

// ───────── Recurring rules ─────────

export const RULE_COLUMNS =
  "id, name, type, amount, estimated_amount, is_variable_amount, is_variable_date, is_split, source_account_id, destination_account_id, category_id, description, note, recurrence_interval, execution_day_rule, execution_day_of_month, execution_weekend_adjustment, period_day_rule, period_day_of_month, period_offset_months, starts_on, ends_on, auto_post, archived";

async function ownRule(userId: string, id: string) {
  const rule = must(
    await supabaseAdmin.from("recurring_rules").select(RULE_COLUMNS).match({ id, user_id: userId }),
  )[0];
  if (!rule) throw new ToolError("No such rule. Use an id from list_recurring_rules.");
  return rule;
}

const describeRule = (
  rule: Awaited<ReturnType<typeof ownRule>>,
  book: Book,
  changes?: FieldChange[],
): ChangeItem => ({
  title: rule.name,
  details: [
    book.money(Number(rule.amount ?? rule.estimated_amount ?? 0), rule.source_account_id),
    book.name(rule.source_account_id),
    book.name(rule.category_id),
  ].filter((x): x is string => !!x),
  ...(changes && { changes }),
});

/** Payments that still wait are planned again when the app is next opened. */
async function replan(userId: string, ruleId: string) {
  saved(
    await supabaseAdmin
      .from("recurring_occurrences")
      .delete()
      .match({ rule_id: ruleId, status: "pending" }),
  );
  must(
    await supabaseAdmin
      .from("settings")
      .update({ last_recurring_sweep_on: null })
      .eq("user_id", userId)
      .select("id"),
  );
}

async function planUpdateRule(a: Args, { userId }: ToolCaller): Promise<PlannedChange> {
  const [rule, book] = await Promise.all([ownRule(userId, String(a.rule_id)), loadBook(userId)]);
  if (rule.archived) throw new ToolError("This rule is archived; the user can restore it first.");
  if (rule.is_split && ["amount", "category", "description", "note"].some((key) => has(a, key))) {
    throw new ToolError("This rule is split into parts; the user changes those in Settings.");
  }
  const bad = unknownPlaceholders(
    text(a.name),
    text(a.description),
    typeof a.note === "string" ? a.note : undefined,
  );
  if (bad.length) throw new ToolError(`Unknown placeholder: ${bad.join(", ")}`);
  const columns: Record<string, string | number | boolean | null> = {};
  const changes: FieldChange[] = [];
  const set = (
    column: keyof typeof rule,
    field: string,
    value: string | number | boolean | null,
    show: (v: never) => string | null = (v) => (v == null ? null : String(v)),
  ) => {
    const old = rule[column];
    if ((old ?? null) === value) return;
    columns[column] = value;
    changes.push({ field, from: show(old as never), to: show(value as never) });
  };
  const yesNo = (v: boolean) => (v ? "yes" : "no");
  const open = book.accounts.filter((r) => !r.archived);
  const from = has(a, "account")
    ? pick(open, text(a.account) ?? "", "open account").id
    : rule.source_account_id;
  if (has(a, "to_account") && rule.type !== "transfer") {
    throw new ToolError("to_account is for transfers only");
  }
  const to = has(a, "to_account")
    ? pick(open, text(a.to_account) ?? "", "open account").id
    : rule.destination_account_id;
  if (to && (to === from || book.currency(to) !== book.currency(from))) {
    throw new ToolError("The two accounts must differ and have the same currency");
  }
  if (rule.type === "transfer" && has(a, "category")) {
    throw new ToolError("A transfer has no category");
  }
  if (has(a, "name")) set("name", "name", text(a.name) ?? rule.name);
  if (has(a, "amount")) {
    const amount = cents(Number(a.amount));
    if (!(amount > 0)) throw new ToolError("amount must be at least 0.01");
    set(rule.is_variable_amount ? "estimated_amount" : "amount", "amount", amount, (v: number) =>
      book.money(v, from),
    );
  }
  set("source_account_id", "account", from, book.name);
  set("destination_account_id", "to_account", to, book.name);
  if (has(a, "category")) {
    const id =
      a.category === null
        ? null
        : pick(
            book.categories.filter((c) => !c.archived && !c.closed_at),
            text(a.category) ?? "",
            "open category",
          ).id;
    set("category_id", "category", id, book.name);
  }
  if (has(a, "description")) set("description", "description", text(a.description) ?? null);
  if (has(a, "note")) set("note", "note", text(a.note) ?? null);

  const occurrences = must(
    await supabaseAdmin
      .from("recurring_occurrences")
      .select("due_on, effective_on, status, proposed_at")
      .eq("rule_id", rule.id)
      .order("due_on"),
  );
  const today = toISODate(new Date());
  const schedule = ruleChange(rule, a, occurrences, today);
  if (typeof schedule === "string") throw new ToolError(schedule);
  const AS_TOLD = { None: "keep", PreviousBusinessDay: "before", NextBusinessDay: "after" };
  const { columns: timing, past, next } = schedule;
  set("recurrence_interval", "every_months", timing.recurrence_interval);
  if (
    timing.execution_day_rule !== rule.execution_day_rule ||
    timing.execution_day_of_month !== rule.execution_day_of_month
  ) {
    const day = (r: typeof timing) =>
      r.execution_day_rule === "LastDay"
        ? "last"
        : r.execution_day_rule === "FirstDay"
          ? "1"
          : String(r.execution_day_of_month);
    columns.execution_day_rule = timing.execution_day_rule;
    columns.execution_day_of_month = timing.execution_day_of_month;
    changes.push({ field: "day_of_month", from: day(rule), to: day(timing) });
  }
  set(
    "execution_weekend_adjustment",
    "on_weekend",
    timing.execution_weekend_adjustment,
    (v: keyof typeof AS_TOLD) => AS_TOLD[v],
  );
  set("ends_on", "ends_on", timing.ends_on);
  const replanned = ["recurrence", "execution", "ends_on"].some((p) =>
    Object.keys(columns).some((c) => c.startsWith(p)),
  );

  if (has(a, "book_automatically")) {
    if (
      a.book_automatically === true &&
      (rule.is_variable_amount || rule.is_variable_date || rule.is_split)
    ) {
      throw new ToolError("Its payments differ, so the user confirms each one");
    }
    set("auto_post", "book_automatically", a.book_automatically === true, yesNo);
  }
  const auto = columns.auto_post ?? rule.auto_post;
  const overdue = replanned
    ? past
    : columns.auto_post
      ? occurrences
          .filter((o) => o.status === "pending" && o.effective_on <= today)
          .map((o) => o.effective_on)
      : [];
  if (auto && overdue.length) {
    throw new ToolError(
      `Not changed: this would book payments of the past at once (${overdue.slice(0, 5).join(", ")}). The user can confirm or skip those first.`,
    );
  }
  if (replanned && occurrences.some((o) => o.status === "pending" && o.proposed_at)) {
    throw new ToolError(
      "Not changed: a bill waits to be confirmed for this rule. The user confirms or discards it first.",
    );
  }
  if (!changes.length)
    throw new ToolError("Nothing would change: the rule already looks like that");
  return {
    items: [describeRule(rule, book, changes)],
    warnings: [],
    table: "recurring_rules",
    rowIds: [rule.id],
    apply: async () => {
      saved(
        await supabaseAdmin
          .from("recurring_rules")
          .update(columns as TablesUpdate<"recurring_rules">)
          .match({ id: rule.id, user_id: userId }),
      );
      if (replanned) await replan(userId, rule.id);
      return { next_payments: next };
    },
  };
}

async function planStopRule(a: Args, { userId }: ToolCaller): Promise<PlannedChange> {
  const [rule, book] = await Promise.all([ownRule(userId, String(a.rule_id)), loadBook(userId)]);
  const { count, error } = await supabaseAdmin
    .from("transactions")
    .select("id", { count: "exact", head: true })
    .match({ user_id: userId, recurring_rule_id: rule.id });
  if (error) throw new Error(error.message);
  const remove = a.delete === true;
  if (remove && count) {
    throw new ToolError(
      `Not deleted: ${count} booked payments belong to this rule. Leave out delete to stop it; the payments stay.`,
    );
  }
  if (!remove && rule.archived) throw new ToolError("This rule is stopped already");
  return {
    items: [describeRule(rule, book)],
    warnings: remove ? ["no_undo"] : [],
    table: "recurring_rules",
    rowIds: [rule.id],
    apply: async () => {
      if (remove) {
        // Its planned payments go with it.
        saved(
          await supabaseAdmin
            .from("recurring_rules")
            .delete()
            .match({ id: rule.id, user_id: userId }),
        );
        return { deleted: true };
      }
      saved(
        await supabaseAdmin
          .from("recurring_rules")
          .update({ archived: true })
          .match({ id: rule.id, user_id: userId }),
      );
      saved(
        await supabaseAdmin
          .from("recurring_occurrences")
          .delete()
          .match({ rule_id: rule.id, status: "pending" }),
      );
      return { stopped: true, note: "Booked payments stay. The user can restore it in Settings." };
    },
  };
}

// ───────── Budgets ─────────

async function planBudgets(a: Args, { userId }: ToolCaller): Promise<PlannedChange> {
  const month = `${a.month}-01`;
  const rows = must(
    await supabaseAdmin.rpc("category_month_spending_for_user", {
      p_user_id: userId,
      p_month: month,
    }),
  ).map((r) => ({ ...r, id: r.category_id }));
  const budgets = (a.budgets as { category: string; amount: number }[]).map((b) => {
    const row = pick(rows, b.category.trim(), "category with a budget");
    if (row.is_scope) throw new ToolError(`${row.name} is a scope: it has no monthly budget`);
    return { row, amount: cents(b.amount) };
  });
  if (new Set(budgets.map((b) => b.row.id)).size < budgets.length) {
    throw new ToolError("A category is named twice");
  }
  const later = a.and_later_months === true;
  return {
    items: budgets.map(({ row, amount }) => ({
      title: row.name,
      details: [`${a.month}${later ? " →" : ""}`],
      changes: [{ field: "budget", from: Number(row.allocated).toFixed(2), to: amount.toFixed(2) }],
    })),
    warnings: [],
    table: "category_budgets",
    rowIds: budgets.map((b) => b.row.id),
    apply: async () => {
      const { error } = await supabaseAdmin.rpc("set_month_budgets_for_user", {
        p_user_id: userId,
        p_month: month,
        p_scope: later ? "forward" : "month",
        p_amounts: budgets.map((b) => ({ category_id: b.row.id, amount: b.amount })),
      });
      saved({ data: true, error });
    },
  };
}

async function planMove(a: Args, { userId }: ToolCaller): Promise<PlannedChange> {
  const categories = must(
    await supabaseAdmin
      .from("categories")
      .select("id, name, archived, closed_at, rolls_over")
      .eq("user_id", userId),
  ).filter((c) => c.rolls_over && !c.archived && !c.closed_at);
  const side = (key: string) =>
    text(a[key]) ? pick(categories, text(a[key])!, "open savings category") : null;
  const from = side("from");
  const to = side("to");
  if (!from && !to) throw new ToolError("Give from, to, or both");
  if (from?.id === to?.id) throw new ToolError("from and to must differ");
  const amount = cents(Number(a.amount));
  if (!(amount > 0)) throw new ToolError("amount must be at least 0.01");
  const date = text(a.date) ?? toISODate(new Date());
  return {
    items: [
      {
        title: `${from?.name ?? "–"} → ${to?.name ?? "–"}`,
        details: [amount.toFixed(2), date, text(a.note)].filter((x): x is string => !!x),
      },
    ],
    warnings: [],
    table: "category_reallocations",
    rowIds: [from?.id ?? to!.id],
    apply: async () => {
      const row = saved(
        await supabaseAdmin
          .from("category_reallocations")
          .insert({
            user_id: userId,
            from_category_id: from?.id ?? null,
            to_category_id: to?.id ?? null,
            amount,
            occurred_on: date,
            note: text(a.note) ?? null,
          })
          .select("id")
          .single(),
      );
      return { id: row.id };
    },
  };
}

export const CHANGE_TOOLS: McpTool[] = [
  changeTool({
    name: "update_transaction",
    title: "Change a booked transaction",
    description: `${ASK} Changes the given fields of a booked entry and keeps the rest. For a part of a split purchase use the part's id; date and account then change for all parts. The type cannot be changed.`,
    needs: "full",
    properties: { transaction_id: UUID, ...ENTRY_CHANGES },
    required: ["transaction_id"],
    plan: planUpdate,
  }),
  changeTool({
    name: "split_transaction",
    title: "Split a transaction",
    description: `${ASK} Divides a booked entry into parts with their own category, for example a shopping bill with groceries and clothes. The parts must add up to its amount.`,
    needs: "full",
    properties: {
      transaction_id: UUID,
      parts: {
        type: "array",
        minItems: 2,
        maxItems: 20,
        items: {
          type: "object",
          properties: {
            amount: ENTRY_PROPERTIES.amount,
            category: { type: "string", description: "Name or id. Left out: as the entry has it." },
            description: ENTRY_PROPERTIES.description,
            reimbursable: ENTRY_PROPERTIES.reimbursable,
            person: ENTRY_PROPERTIES.person,
          },
          required: ["amount"],
          additionalProperties: false,
        },
      },
    },
    required: ["transaction_id", "parts"],
    plan: planSplit,
  }),
  changeTool({
    name: "delete_transactions",
    title: "Delete booked transactions",
    description:
      "Very risky: deletes booked entries for good, with their attachments and repayment links, and changes account balances. There is no undo. List each entry to the user (date, amount, description) and get a clear yes for exactly these. To correct an entry use update_transaction instead.",
    needs: "full",
    properties: {
      transaction_ids: IDS,
      whole_split: {
        type: "boolean",
        description: "Needed for a split purchase: deletes all its parts.",
      },
    },
    required: ["transaction_ids"],
    plan: planDelete,
  }),
  changeTool({
    name: "unlink_repayments",
    title: "Remove repayment links",
    description: `${ASK} Removes the link between an expense and incomes that repay it; both entries stay. To move a repayment to another expense, unlink it here and then call link_repayments.`,
    needs: "full",
    properties: {
      expense_id: { ...UUID, description: "The expense, booked or in Pending." },
      income_ids: IDS,
    },
    required: ["expense_id", "income_ids"],
    plan: planUnlink,
  }),
  changeTool({
    name: "update_pending",
    title: "Change an entry in Pending",
    description:
      "Changes the given fields of an entry that waits in Pending and keeps the rest. Nothing is booked; the user still confirms it. Ask first if the entry did not come from you.",
    needs: "propose",
    properties: { pending_id: UUID, ...ENTRY_CHANGES },
    required: ["pending_id"],
    plan: planUpdatePending,
  }),
  changeTool({
    name: "reject_pending",
    title: "Reject entries in Pending",
    description:
      "Takes entries out of Pending without booking them, for example duplicates. The user can restore them there. Ask first if an entry did not come from you.",
    needs: "propose",
    properties: {
      pending_ids: IDS,
      reason: { type: "string", maxLength: 200, description: "Shown to the user." },
    },
    required: ["pending_ids"],
    plan: planReject,
  }),
  changeTool({
    name: "confirm_pending",
    title: "Confirm entries in Pending",
    description:
      "Books entries that wait in Pending, as they are. They count at once, so only confirm what the user told you to. Correct them with update_pending before.",
    needs: "book",
    properties: { pending_ids: IDS },
    required: ["pending_ids"],
    plan: planConfirm,
  }),
  changeTool({
    name: "update_recurring_rule",
    title: "Change a recurring rule",
    description: `${ASK} Changes the given fields of a recurring rule for its coming payments; booked ones stay. To change when it started, stop it and create a new one.`,
    needs: "full",
    properties: {
      rule_id: UUID,
      name: { type: "string", minLength: 1, maxLength: 200 },
      amount: {
        type: "number",
        exclusiveMinimum: 0,
        description: "Per payment; the estimate if the amount varies.",
      },
      account: ENTRY_PROPERTIES.account,
      to_account: ENTRY_PROPERTIES.to_account,
      category: clearable(ENTRY_PROPERTIES.category),
      description: { type: "string", minLength: 1, maxLength: 500 },
      note: clearable(ENTRY_PROPERTIES.note),
      every_months: { type: "integer", minimum: 1, maximum: 12 },
      day_of_month: { anyOf: [{ type: "integer", minimum: 1, maximum: 31 }, { const: "last" }] },
      on_weekend: { type: "string", enum: ["keep", "before", "after"] },
      ends_on: clearable({ ...DATE, description: "YYYY-MM-DD, its last day." }),
      book_automatically: { type: "boolean" },
    },
    required: ["rule_id"],
    plan: planUpdateRule,
  }),
  changeTool({
    name: "stop_recurring_rule",
    title: "Stop or delete a recurring rule",
    description: `${ASK} Stops a rule: no further payments, booked ones stay, and the user can restore it in Settings. With delete it is gone for good, which only works while nothing was booked from it.`,
    needs: "full",
    properties: {
      rule_id: UUID,
      delete: { type: "boolean", description: "Delete for good instead of stopping it." },
    },
    required: ["rule_id"],
    plan: planStopRule,
  }),
  changeTool({
    name: "set_budgets",
    title: "Set monthly budgets",
    description: `${ASK} Sets the budget of categories for a month, in the user's main currency. Look at get_month_budgets first.`,
    needs: "full",
    properties: {
      month: { type: "string", pattern: "^\\d{4}-(0[1-9]|1[0-2])$", description: "YYYY-MM" },
      budgets: {
        type: "array",
        minItems: 1,
        maxItems: 100,
        items: {
          type: "object",
          properties: {
            category: { type: "string", minLength: 1, description: "Name or id." },
            amount: { type: "number", minimum: 0 },
          },
          required: ["category", "amount"],
          additionalProperties: false,
        },
      },
      and_later_months: {
        type: "boolean",
        description: "Also for all later months. Default: this month only.",
      },
    },
    required: ["month", "budgets"],
    plan: planBudgets,
  }),
  changeTool({
    name: "move_savings",
    title: "Move money between savings categories",
    description: `${ASK} Moves money that savings categories hold, in the user's main currency. No account changes. Without from it comes out of unassigned money, without to it goes back there.`,
    needs: "full",
    properties: {
      from: { type: "string", description: "Savings category: name or id." },
      to: { type: "string", description: "Savings category: name or id." },
      amount: { type: "number", exclusiveMinimum: 0 },
      date: { ...DATE, description: "YYYY-MM-DD. Today if left out." },
      note: { type: "string", maxLength: 500 },
    },
    required: ["amount"],
    plan: planMove,
  }),
];
