// Server-only: tools for what the entries hang on: accounts, categories, scopes, due
// payments, IOUs, imported statements and collections. Built like mcpChanges.server.ts.

import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { TablesUpdate } from "@/integrations/supabase/types";
import type { ChangeWarning, FieldChange } from "@/lib/ai/chatActions";
import { CURRENCIES } from "@/lib/currencies";
import { interpolate, resolveFormatLocale } from "@/lib/placeholders";
import { execIndexForDue, parseISODate, periodBoundsForDue, toISODate } from "@/lib/recurrence";
import { writeOffReimbursable } from "@/lib/writeOff";
import {
  ASK,
  bookedRows,
  cents,
  changeTool,
  clearable,
  has,
  IDS,
  loadBook,
  RULE_COLUMNS,
  saved,
} from "./mcpChanges.server";
import { findRepaidExpense } from "./mcpRepayments.server";
import {
  DATE,
  ENTRY_PROPERTIES,
  must,
  ownNames,
  pick,
  text,
  ToolError,
  UUID,
  type Args,
  type McpTool,
  type PlannedChange,
  type ToolCaller,
} from "./mcpShared.server";
import { loadOwnStatement } from "./mcpStatements.server";
import {
  applyLineDecision,
  commitStatementLines,
  deleteImportWithFile,
} from "./statements.detail.server";
import { bookTransaction } from "./transactions.server";

const today = () => toISODate(new Date());
const NAME = { type: "string", minLength: 1, maxLength: 200 };
const yesNo = (v: unknown) => (v ? "yes" : "no");
const plain = (v: unknown) => (v == null || v === "" ? null : String(v));

/** Collects the columns that differ from the row as it is. */
function differ(row: Record<string, unknown> | null) {
  const columns: Record<string, unknown> = {};
  const changes: FieldChange[] = [];
  return {
    columns,
    changes,
    set: (
      column: string,
      field: string,
      value: unknown,
      show: (v: unknown) => string | null = plain,
    ) => {
      const old = row?.[column] ?? null;
      const same = typeof value === "number" && old != null ? Number(old) === value : old === value;
      if (same || (!row && value == null)) return;
      columns[column] = value;
      changes.push({ field, from: row ? show(old) : null, to: show(value) });
    },
    check: () => {
      if (!changes.length) throw new ToolError("Nothing would change: it already looks like that");
    },
  };
}

async function countRows(
  query: PromiseLike<{ count: number | null; error: { message: string } | null }>,
): Promise<number> {
  const { count, error } = await query;
  if (error) throw new Error(error.message);
  return count ?? 0;
}
const COUNT = { count: "exact", head: true } as const;

/** A new account or category must not share its name: tools find them by it. */
function freeName(rows: { id: string; name: string }[], name: string, ownId?: string) {
  const same = rows.find(
    (r) => r.id !== ownId && r.name.trim().toLowerCase() === name.toLowerCase(),
  );
  if (same) throw new ToolError(`"${same.name}" exists already`);
}

// ───────── Accounts ─────────

async function accountsOf(userId: string) {
  return must(
    await supabaseAdmin
      .from("accounts")
      .select("id, name, type, archived, opening_balance, currency_code")
      .eq("user_id", userId)
      .order("name"),
  );
}

async function planSaveAccount(a: Args, { userId }: ToolCaller): Promise<PlannedChange> {
  const accounts = await accountsOf(userId);
  const row = text(a.account) ? pick(accounts, text(a.account)!, "account") : null;
  const d = differ(row);
  const name = text(a.name);
  if (!row && !name) throw new ToolError("A new account needs a name");
  if (row && (has(a, "type") || has(a, "currency"))) {
    throw new ToolError("Type and currency of an existing account are changed in Settings");
  }
  if (name) {
    freeName(accounts, name, row?.id);
    d.set("name", "name", name);
  }
  if (has(a, "restore")) {
    if (!row || a.restore !== true) throw new ToolError("restore is for archived accounts");
    d.set("archived", "archived", false, yesNo);
  }
  let currency = row?.currency_code;
  if (!row) {
    d.set("type", "type", a.type ?? "asset");
    const main = must(
      await supabaseAdmin.from("settings").select("currency_code").eq("user_id", userId).limit(1),
    )[0]?.currency_code;
    currency = text(a.currency)?.toUpperCase() ?? main ?? "CHF";
    const known = CURRENCIES.find((c) => c.code === currency);
    if (!known) {
      throw new ToolError(`currency must be one of ${CURRENCIES.map((c) => c.code).join(", ")}`);
    }
    d.set("currency_code", "currency", currency);
    d.columns.currency_symbol = known.symbol;
  }
  if (has(a, "opening_balance")) {
    d.set(
      "opening_balance",
      "opening_balance",
      cents(Number(a.opening_balance)),
      (v) => `${currency} ${Number(v ?? 0).toFixed(2)}`,
    );
  }
  d.check();
  const id = row?.id ?? crypto.randomUUID();
  return {
    items: [{ title: row?.name ?? name!, details: [], changes: d.changes }],
    warnings: [],
    table: "accounts",
    rowIds: [id],
    apply: async () => {
      const columns = d.columns as TablesUpdate<"accounts">;
      saved(
        row
          ? await supabaseAdmin
              .from("accounts")
              .update(columns)
              .match({ id, user_id: userId })
              .select("id")
          : await supabaseAdmin
              .from("accounts")
              .insert({
                ...columns,
                id,
                user_id: userId,
                name: name!,
                type: a.type === "liability" ? "liability" : "asset",
              })
              .select("id"),
      );
      return { id };
    },
  };
}

async function planRemoveAccount(a: Args, { userId }: ToolCaller): Promise<PlannedChange> {
  const [accounts, book] = await Promise.all([accountsOf(userId), loadBook(userId)]);
  const row = pick(accounts, text(a.account) ?? "", "account");
  const { id } = row;
  const either = `source_account_id.eq.${id},destination_account_id.eq.${id}`;
  const [rules, waiting] = await Promise.all([
    countRows(
      supabaseAdmin
        .from("recurring_rules")
        .select("id", COUNT)
        .match({ user_id: userId, archived: false })
        .or(either),
    ),
    countRows(
      supabaseAdmin
        .from("pending_transactions")
        .select("id", COUNT)
        .match({ user_id: userId, status: "pending" })
        .or(either),
    ),
  ]);
  if (rules || waiting) {
    throw new ToolError(
      `Not changed: ${rules} recurring rules and ${waiting} entries in Pending use this account. Move or stop them first.`,
    );
  }
  if (a.delete === true) {
    const used = await countRows(
      supabaseAdmin.from("transactions").select("id", COUNT).eq("user_id", userId).or(either),
    );
    if (used) {
      throw new ToolError(
        `Not deleted: ${used} transactions belong to this account. Archive it instead (leave out delete).`,
      );
    }
    return {
      items: [{ title: row.name, details: [] }],
      warnings: ["no_undo"],
      table: "accounts",
      rowIds: [id],
      apply: async () => {
        saved(
          await supabaseAdmin.from("accounts").delete().match({ id, user_id: userId }).select("id"),
        );
        return { deleted: true };
      },
    };
  }
  if (row.archived) throw new ToolError("This account is archived already");
  const [held] = must(await supabaseAdmin.from("account_balances").select("balance").eq("id", id));
  const balance = cents(Number(held?.balance ?? 0));
  const counter = text(a.move_rest_to)
    ? pick(
        book.accounts.filter((r) => !r.archived && r.id !== id),
        text(a.move_rest_to)!,
        "other open account",
      )
    : null;
  const category = text(a.book_rest_as)
    ? pick(
        book.categories.filter((c) => !c.archived && !c.closed_at),
        text(a.book_rest_as)!,
        "open category",
      )
    : null;
  if (balance !== 0 && !counter === !category) {
    throw new ToolError(
      `It still holds ${book.money(balance, id)}. Give either move_rest_to (another account) or book_rest_as (a category).`,
    );
  }
  return {
    items: [
      {
        title: row.name,
        details: [],
        changes: [
          { field: "archived", from: "no", to: "yes" },
          ...(balance !== 0
            ? [
                {
                  field: "rest",
                  from: book.money(balance, id),
                  to: (counter ?? category)!.name,
                },
              ]
            : []),
        ],
      },
    ],
    warnings: [],
    table: "accounts",
    rowIds: [id],
    apply: async () => {
      const { error } = await supabaseAdmin.rpc("archive_account_for_user", {
        p_user_id: userId,
        p_account_id: id,
        p_counter_account_id: balance !== 0 ? (counter?.id ?? null) : null,
        p_category_id: balance !== 0 ? (category?.id ?? null) : null,
        p_on: today(),
        p_description: text(a.description) ?? null,
      });
      saved({ data: true, error });
      return { archived: true };
    },
  };
}

// ───────── Categories, groups and scopes ─────────

async function categoriesOf(userId: string) {
  return must(
    await supabaseAdmin
      .from("categories")
      .select(
        "id, name, archived, is_scope, closed_at, rolls_over, group_id, allocated_budget, sweep_target_category_id, funding_category_id",
      )
      .eq("user_id", userId)
      .order("name"),
  );
}
type CategoryRow = Awaited<ReturnType<typeof categoriesOf>>[number];
const savingsOf = (rows: CategoryRow[]) =>
  rows.filter((c) => c.rolls_over && !c.is_scope && !c.archived);
const nameIn = (rows: { id: string; name: string }[]) => (v: unknown) =>
  rows.find((r) => r.id === v)?.name ?? null;

async function groupsOf(userId: string) {
  return must(
    await supabaseAdmin
      .from("category_groups")
      .select("id, name, kind, sort_order")
      .eq("user_id", userId)
      .order("sort_order"),
  );
}

/** Adds or updates a row of `categories`; scopes are rows of it too. */
async function saveCategory(
  userId: string,
  row: CategoryRow | null,
  id: string,
  columns: Record<string, unknown>,
) {
  const values = columns as TablesUpdate<"categories">;
  saved(
    row
      ? await supabaseAdmin
          .from("categories")
          .update(values)
          .match({ id, user_id: userId })
          .select("id")
      : await supabaseAdmin
          .from("categories")
          .insert({ ...values, id, user_id: userId, name: String(columns.name) })
          .select("id"),
  );
  return { id };
}

async function planSaveCategory(a: Args, { userId }: ToolCaller): Promise<PlannedChange> {
  const [categories, groups] = await Promise.all([categoriesOf(userId), groupsOf(userId)]);
  const own = categories.filter((c) => !c.is_scope);
  const row = text(a.category) ? pick(own, text(a.category)!, "category") : null;
  const d = differ(row);
  const name = text(a.name);
  if (!row && !name) throw new ToolError("A new category needs a name");
  if (name) {
    freeName(categories, name, row?.id);
    d.set("name", "name", name);
  }
  if (has(a, "restore")) {
    if (!row || a.restore !== true) throw new ToolError("restore is for archived categories");
    d.set("archived", "archived", false, yesNo);
  }
  let savings = has(a, "savings") ? a.savings === true : undefined;
  if (has(a, "group")) {
    const group = a.group === null ? null : pick(groups, text(a.group) ?? "", "group");
    d.set("group_id", "group", group?.id ?? null, nameIn(groups));
    if (group?.kind === "savings") {
      if (savings === false)
        throw new ToolError("A category in a savings group keeps what is left");
      savings = true;
    }
  }
  if (savings !== undefined) d.set("rolls_over", "savings", savings, yesNo);
  if (has(a, "monthly_budget")) {
    if (row) throw new ToolError("Use set_budgets to change the budget of an existing category");
    d.set("allocated_budget", "budget", cents(Number(a.monthly_budget)), (v) =>
      Number(v ?? 0).toFixed(2),
    );
  }
  if (has(a, "unspent_goes_to")) {
    const target =
      a.unspent_goes_to === null
        ? null
        : pick(
            savingsOf(own).filter((c) => c.id !== row?.id),
            text(a.unspent_goes_to) ?? "",
            "savings category",
          );
    d.set("sweep_target_category_id", "unspent_goes_to", target?.id ?? null, nameIn(own));
  }
  d.check();
  if (!row) d.columns.sort_order = categories.length;
  const id = row?.id ?? crypto.randomUUID();
  return {
    items: [{ title: row?.name ?? name!, details: [], changes: d.changes }],
    warnings: [],
    table: "categories",
    rowIds: [id],
    apply: () => saveCategory(userId, row, id, d.columns),
  };
}

async function planRemoveCategory(a: Args, { userId }: ToolCaller): Promise<PlannedChange> {
  const categories = await categoriesOf(userId);
  const row = pick(categories, text(a.category) ?? "", "category or scope");
  const { id } = row;
  const used = { user_id: userId, category_id: id };
  const [rules, entries] = await Promise.all([
    countRows(
      supabaseAdmin
        .from("recurring_rules")
        .select("id", COUNT)
        .match({ ...used, archived: false }),
    ),
    countRows(supabaseAdmin.from("transactions").select("id", COUNT).match(used)),
  ]);
  if (rules) {
    throw new ToolError(
      `Not changed: ${rules} recurring rules use it. Give them another category first.`,
    );
  }
  if (a.delete === true) {
    const warnings: ChangeWarning[] = ["no_undo"];
    if (entries) warnings.push("loses_category");
    return {
      items: [
        {
          title: row.name,
          details: [],
          ...(entries && {
            changes: [{ field: "transactions", from: null, to: String(entries) }],
          }),
        },
      ],
      warnings,
      table: "categories",
      rowIds: [id],
      apply: async () => {
        saved(
          await supabaseAdmin
            .from("categories")
            .delete()
            .match({ id, user_id: userId })
            .select("id"),
        );
        return { deleted: true };
      },
    };
  }
  if (row.is_scope) throw new ToolError("A scope is closed with close_scope, or deleted");
  if (row.archived) throw new ToolError("This category is archived already");
  const target = text(a.move_rest_to)
    ? pick(
        savingsOf(categories).filter((c) => c.id !== id),
        text(a.move_rest_to)!,
        "other savings category",
      )
    : null;
  if (target && !row.rolls_over) throw new ToolError("move_rest_to is for savings categories");
  return {
    items: [
      {
        title: row.name,
        details: [],
        changes: [
          { field: "archived", from: "no", to: "yes" },
          ...(target ? [{ field: "rest", from: null, to: target.name }] : []),
        ],
      },
    ],
    warnings: [],
    table: "categories",
    rowIds: [id],
    apply: async () => {
      if (!row.rolls_over) return saveCategory(userId, row, id, { archived: true });
      const { error } = await supabaseAdmin.rpc("archive_savings_envelope_for_user", {
        p_user_id: userId,
        p_id: id,
        p_move_remaining_to: target?.id ?? null,
      });
      if (error?.message.includes("a target savings envelope is required")) {
        throw new ToolError("It still holds money. Give move_rest_to, a savings category.");
      }
      saved({ data: true, error });
      return { archived: true };
    },
  };
}

async function planGroup(a: Args, { userId }: ToolCaller): Promise<PlannedChange> {
  const groups = await groupsOf(userId);
  const row = text(a.group) ? pick(groups, text(a.group)!, "group") : null;
  const name = text(a.name);
  if (a.delete === true) {
    if (!row) throw new ToolError("Name the group to delete");
    return {
      items: [
        { title: row.name, details: [], changes: [{ field: "group", from: row.name, to: null }] },
      ],
      warnings: ["no_undo"],
      table: "category_groups",
      rowIds: [row.id],
      apply: async () => {
        saved(
          await supabaseAdmin
            .from("category_groups")
            .delete()
            .match({ id: row.id, user_id: userId })
            .select("id"),
        );
        return { deleted: true, note: "Its categories stay, without a group." };
      },
    };
  }
  if (!name) throw new ToolError("Give the name");
  freeName(groups, name, row?.id);
  if (row && has(a, "kind")) throw new ToolError("The kind of an existing group stays");
  if (!row && !has(a, "kind")) throw new ToolError("A new group needs a kind");
  const d = differ(row);
  d.set("name", "name", name);
  if (!row) d.set("kind", "kind", a.kind);
  d.check();
  const id = row?.id ?? crypto.randomUUID();
  return {
    items: [{ title: row?.name ?? name, details: [], changes: d.changes }],
    warnings: [],
    table: "category_groups",
    rowIds: [id],
    apply: async () => {
      saved(
        row
          ? await supabaseAdmin
              .from("category_groups")
              .update({ name })
              .match({ id, user_id: userId })
              .select("id")
          : await supabaseAdmin
              .from("category_groups")
              .insert({
                id,
                user_id: userId,
                name,
                kind: a.kind as "income" | "expense" | "savings",
                sort_order: groups.length,
              })
              .select("id"),
      );
      return { id };
    },
  };
}

async function planSaveScope(a: Args, { userId }: ToolCaller): Promise<PlannedChange> {
  const categories = await categoriesOf(userId);
  const scopes = categories.filter((c) => c.is_scope);
  const row = text(a.scope) ? pick(scopes, text(a.scope)!, "scope") : null;
  if (row?.closed_at)
    throw new ToolError("This scope is closed. Reopen it with close_scope first.");
  const d = differ(row);
  const name = text(a.name);
  if (!row && !name) throw new ToolError("A new scope needs a name");
  if (name) {
    freeName(categories, name, row?.id);
    d.set("name", "name", name);
  }
  if (has(a, "funded_by")) {
    const from =
      a.funded_by === null
        ? null
        : pick(savingsOf(categories), text(a.funded_by) ?? "", "savings category");
    d.set("funding_category_id", "funded_by", from?.id ?? null, nameIn(categories));
  }
  if (has(a, "budget")) {
    d.set("allocated_budget", "budget", cents(Number(a.budget)), (v) => Number(v ?? 0).toFixed(2));
  }
  d.check();
  // As createScope() in lib/finance.ts: closing books from one savings category to another.
  if (!row)
    Object.assign(d.columns, { is_scope: true, rolls_over: true, emoji: "🎯", sort_order: 9000 });
  const id = row?.id ?? crypto.randomUUID();
  return {
    items: [{ title: row?.name ?? name!, details: [], changes: d.changes }],
    warnings: [],
    table: "categories",
    rowIds: [id],
    apply: () => saveCategory(userId, row, id, d.columns),
  };
}

async function planCloseScope(a: Args, { userId }: ToolCaller): Promise<PlannedChange> {
  const categories = await categoriesOf(userId);
  const row = pick(
    categories.filter((c) => c.is_scope),
    text(a.scope) ?? "",
    "scope",
  );
  const reopen = a.reopen === true;
  if (!!row.closed_at !== reopen) {
    throw new ToolError(reopen ? "This scope is open" : "This scope is closed already");
  }
  const funding = nameIn(categories)(row.funding_category_id);
  return {
    items: [
      {
        title: row.name,
        details: [],
        changes: [
          { field: "closed", from: yesNo(!reopen ? false : true), to: yesNo(!reopen) },
          ...(funding && !reopen ? [{ field: "funded_by", from: null, to: funding }] : []),
        ],
      },
    ],
    warnings: [],
    table: "categories",
    rowIds: [row.id],
    apply: async () => {
      const own = { p_user_id: userId, p_scope_id: row.id };
      const { error } = reopen
        ? await supabaseAdmin.rpc("reopen_scope_for_user", own)
        : await supabaseAdmin.rpc("close_scope_for_user", { ...own, p_note: text(a.note) ?? null });
      saved({ data: true, error });
    },
  };
}

// ───────── IOUs and due payments ─────────

async function planSettle(a: Args, { userId }: ToolCaller): Promise<PlannedChange> {
  const id = String(a.expense_id);
  const [[row], book] = await Promise.all([bookedRows(userId, [id]), loadBook(userId)]);
  if (!row.is_reimbursable) throw new ToolError("Nobody owes anything on this entry");
  const state = row.reimbursable_status ?? "open";
  const how = String(a.how);
  if (how === "reopen" ? state !== "cancelled" : state !== "open") {
    throw new ToolError(`This IOU is ${state.replace("_", " ")}`);
  }
  let category: { id: string; name: string } | null = null;
  if (how === "write_off") {
    if (!text(a.category)) throw new ToolError("write_off needs the category that bears the rest");
    category = pick(
      book.categories.filter((c) => !c.archived && !c.closed_at),
      text(a.category)!,
      "open category",
    );
  } else if (has(a, "category")) throw new ToolError("category goes with write_off");
  return {
    items: [
      book.describe(row, [
        {
          field: "iou",
          from: state,
          to: { write_off: "written_off", cancel: "cancelled", reopen: "open" }[how]!,
        },
        ...(category && category.id !== row.category_id
          ? [{ field: "category", from: book.name(row.category_id), to: category.name }]
          : []),
      ]),
    ],
    warnings: [],
    table: "transactions",
    rowIds: [id],
    apply: async () => {
      if (category) {
        const { skippedSettlingIds } = await writeOffReimbursable(supabaseAdmin, id, {
          categoryId: category.id,
          note: text(a.note),
        });
        return skippedSettlingIds.length
          ? { note: "Repayments that also cover other expenses kept their category." }
          : {};
      }
      saved(
        await supabaseAdmin
          .from("transactions")
          .update({
            reimbursable_status: how === "cancel" ? "cancelled" : "open",
            reimbursable_cancel_reason: how === "cancel" ? (text(a.note) ?? null) : null,
          })
          .match({ id, user_id: userId })
          .select("id"),
      );
    },
  };
}

const DUE =
  `id, due_on, effective_on, proposed_amount, proposed_occurred_on, rule:recurring_rules!inner(user_id, ${RULE_COLUMNS})` as const;

async function duePayments(userId: string, filter: { until?: string; ids?: string[] }) {
  let query = supabaseAdmin
    .from("recurring_occurrences")
    .select(DUE)
    .eq("rule.user_id", userId)
    .eq("rule.archived", false)
    .eq("status", "pending")
    .order("effective_on")
    .limit(200);
  if (filter.until) query = query.lte("effective_on", filter.until);
  if (filter.ids) query = query.in("id", filter.ids);
  const rows = must(await query);
  const missing = filter.ids?.filter((id) => !rows.some((r) => r.id === id)) ?? [];
  if (missing.length) {
    throw new ToolError(`Not a payment that is still due: ${missing.join(", ")}`);
  }
  return rows;
}

async function planBookDue(a: Args, { userId }: ToolCaller): Promise<PlannedChange> {
  const [[due], book] = await Promise.all([
    duePayments(userId, { ids: [String(a.payment_id)] }),
    loadBook(userId),
  ]);
  const { rule } = due;
  if (rule.is_split) {
    throw new ToolError("This rule is split into parts; the user confirms it on the overview.");
  }
  const amount = has(a, "amount")
    ? cents(Number(a.amount))
    : Number(rule.is_variable_amount ? due.proposed_amount : rule.amount);
  if (!(amount > 0)) throw new ToolError("The amount of this payment varies: give amount");
  const date = text(a.date) ?? due.proposed_occurred_on ?? due.effective_on;
  const [settings] = must(
    await supabaseAdmin.from("settings").select("format_locale").eq("user_id", userId).limit(1),
  );
  const dueDate = parseISODate(due.due_on);
  const { from, to } = periodBoundsForDue(rule, dueDate);
  const fill = (template: string | null) =>
    template
      ? interpolate(template, {
          date: parseISODate(date),
          dueDate,
          periodFrom: from,
          periodTo: to,
          runNumber: execIndexForDue(rule, dueDate),
          locale: resolveFormatLocale(settings?.format_locale),
        })
      : null;
  const entry = {
    occurred_on: date,
    amount,
    type: rule.type,
    source_account_id: rule.source_account_id,
    destination_account_id: rule.destination_account_id,
    destination_amount: null,
    category_id: rule.category_id,
    description: text(a.description) ?? fill(rule.description),
    note: fill(rule.note),
  };
  return {
    items: [
      book.describe({
        ...entry,
        id: due.id,
        is_reimbursable: false,
        reimbursable_counterparty: null,
      }),
    ],
    warnings: [],
    table: "recurring_occurrences",
    rowIds: [due.id],
    apply: async () => {
      const booked = await bookTransaction(userId, {
        ...entry,
        id: crypto.randomUUID(),
        recurring_rule_id: rule.id,
      });
      if (!booked.ok) throw new ToolError(booked.error);
      const { id } = booked.data;
      const { data, error } = await supabaseAdmin
        .from("recurring_occurrences")
        .update({ status: "posted", transaction_id: id, posted_at: new Date().toISOString() })
        .match({ id: due.id, status: "pending" })
        .select("id");
      if (error || !data.length) {
        // Booked meanwhile by the user or the daily run: theirs stays.
        must(
          await supabaseAdmin
            .from("transactions")
            .delete()
            .match({ id, user_id: userId })
            .select("id"),
        );
        throw new ToolError("This payment is no longer due");
      }
      return { transaction_id: id };
    },
  };
}

async function planSkipDue(a: Args, { userId }: ToolCaller): Promise<PlannedChange> {
  const ids = [...new Set(a.payment_ids as string[])];
  const [rows, book] = await Promise.all([duePayments(userId, { ids }), loadBook(userId)]);
  return {
    items: rows.map((r) => ({
      title: r.rule.name,
      details: [
        r.effective_on,
        book.money(
          Number(r.proposed_amount ?? r.rule.amount ?? r.rule.estimated_amount ?? 0),
          r.rule.source_account_id,
        ),
      ],
    })),
    warnings: [],
    table: "recurring_occurrences",
    rowIds: ids,
    apply: async () => {
      saved(
        await supabaseAdmin
          .from("recurring_occurrences")
          .update({ status: "skipped" })
          .in("id", ids)
          .eq("status", "pending")
          .select("id"),
      );
    },
  };
}

// ───────── Statements and balances ─────────

async function ownStatement(userId: string, id: unknown) {
  const detail = await loadOwnStatement(userId, String(id));
  if (!detail) throw new ToolError("No such statement. Use an id from list_statements.");
  return detail;
}

type LineRow = Parameters<typeof commitStatementLines>[2]["rows"][number];

async function planBookLines(a: Args, { userId }: ToolCaller): Promise<PlannedChange> {
  const [detail, book] = await Promise.all([
    ownStatement(userId, a.statement_id),
    loadBook(userId),
  ]);
  const account = detail.import.account_id;
  const wanted = a.lines as Args[];
  if (new Set(wanted.map((l) => l.line_id)).size < wanted.length) {
    throw new ToolError("A line is named twice");
  }
  const rows: LineRow[] = [];
  for (const w of wanted) {
    const line = detail.lines.find((l) => l.id === w.line_id);
    if (!line) throw new ToolError(`No line ${String(w.line_id)} on this statement`);
    if (line.match_status !== "unmatched") {
      throw new ToolError(`"${line.description}" is not missing: it is matched, or ignored`);
    }
    const date = line.booking_date ?? line.value_date;
    if (!date) throw new ToolError(`"${line.description}" has no date`);
    const type: "income" | "expense" = line.amount > 0 ? "income" : "expense";
    let repays: string | null = null;
    if (w.repays != null) {
      if (type !== "income") throw new ToolError("repays is for money in");
      const expense = await findRepaidExpense(userId, String(w.repays));
      if (typeof expense === "string") throw new ToolError(`repays: ${expense}`);
      if (!expense.booked) throw new ToolError("repays: this expense still waits in Pending");
      repays = expense.id;
    }
    rows.push({
      line_id: line.id,
      occurred_on: date,
      amount: Math.abs(line.amount),
      type,
      description: text(w.description) ?? line.suggested_description ?? line.description,
      note:
        text(w.note) ??
        (line.suggested_tags?.length ? line.suggested_tags.map((t) => `#${t}`).join(" ") : null),
      category_id: text(w.category)
        ? pick(
            book.categories.filter((c) => !c.archived && !c.closed_at),
            text(w.category)!,
            "open category",
          ).id
        : (line.suggested_category_id ?? null),
      repays_transaction_id: repays,
    });
  }
  return {
    items: rows.map((r) =>
      book.describe({
        ...r,
        id: r.line_id,
        source_account_id: account,
        destination_account_id: null,
        destination_amount: null,
        is_reimbursable: false,
        reimbursable_counterparty: null,
      }),
    ),
    warnings: [],
    table: "statement_imports",
    rowIds: [detail.import.id],
    apply: async () => {
      const { results } = await commitStatementLines(supabaseAdmin, userId, {
        import_id: detail.import.id,
        rows,
      });
      return { results };
    },
  };
}

async function planDecideLines(a: Args, { userId }: ToolCaller): Promise<PlannedChange> {
  const detail = await ownStatement(userId, a.statement_id);
  const how = a.decision as "confirm" | "ignore" | "link" | "reset";
  const ids = [...new Set(a.line_ids as string[])];
  const lines = ids.map((id) => {
    const line = detail.lines.find((l) => l.id === id);
    if (!line) throw new ToolError(`No line ${id} on this statement`);
    if (how === "confirm" && line.match_status !== "probable") {
      throw new ToolError(`"${line.description}" has no probable match to confirm`);
    }
    return line;
  });
  let target: string | null = null;
  if (how === "link") {
    if (ids.length > 1) throw new ToolError("Link one line at a time");
    target = text(a.transaction_id) ?? null;
    const found = detail.unmatched_app.find((t) => t.transaction_id === target);
    if (!found) throw new ToolError("transaction_id must be one from not_on_statement");
    if (found.amount < 0 !== lines[0].amount < 0) {
      throw new ToolError("One of the two is money in and the other money out");
    }
  } else if (a.transaction_id != null) throw new ToolError("transaction_id goes with link");
  const AFTER = { confirm: "matched", ignore: "ignored", link: "matched", reset: "missing" };
  const NOW = {
    exact: "matched",
    resolved: "matched",
    probable: "probable",
    unmatched: "missing",
    ignored: "ignored",
  };
  return {
    items: lines.map((l) => ({
      title: l.description ?? "",
      details: [l.booking_date ?? l.value_date, l.amount.toFixed(2)].filter(
        (x): x is string => !!x,
      ),
      changes: [{ field: "line", from: NOW[l.match_status], to: AFTER[how] }],
    })),
    warnings: [],
    table: "statement_imports",
    rowIds: [detail.import.id],
    apply: async () => {
      for (const l of lines) {
        await applyLineDecision(supabaseAdmin, {
          line_id: l.id,
          decision: how,
          transaction_id: target,
        });
      }
    },
  };
}

async function planDeleteStatement(a: Args, { userId }: ToolCaller): Promise<PlannedChange> {
  const [detail, names] = await Promise.all([
    ownStatement(userId, a.statement_id),
    ownNames(userId),
  ]);
  const imp = detail.import;
  return {
    items: [
      {
        title: imp.name ?? imp.file_name,
        details: [names.get(imp.account_id), imp.period_from, imp.period_to].filter(
          (x): x is string => !!x,
        ),
      },
    ],
    warnings: ["no_undo"],
    table: "statement_imports",
    rowIds: [imp.id],
    apply: async () => {
      await deleteImportWithFile(supabaseAdmin, imp.id);
      return { deleted: true, note: "Transactions booked from it stay." };
    },
  };
}

async function planBalance(a: Args, { userId }: ToolCaller): Promise<PlannedChange> {
  const book = await loadBook(userId);
  const account = pick(
    book.accounts.filter((r) => !r.archived),
    text(a.account) ?? "",
    "open account",
  );
  const date = String(a.date);
  const balance = cents(Number(a.balance));
  const key = { user_id: userId, account_id: account.id, as_of: date, source: "manual" };
  const [balances, [old]] = await Promise.all([
    supabaseAdmin
      .rpc("account_balances_as_of_for_user", { p_user_id: userId, p_date: date })
      .then(must),
    supabaseAdmin
      .from("account_statements")
      .select("id, statement_balance, status")
      .match(key)
      .then(must),
  ]);
  if (old?.status === "compensated") {
    throw new ToolError(
      "A correction is booked for this day already; the user changes it under Reconcile.",
    );
  }
  const inApp = cents(Number(balances.find((b) => b.id === account.id)?.balance ?? 0));
  const difference = cents(balance - inApp);
  const id = old?.id ?? crypto.randomUUID();
  return {
    items: [
      {
        title: account.name,
        details: [date],
        changes: [
          {
            field: "balance",
            from: old ? book.money(Number(old.statement_balance), account.id) : null,
            to: book.money(balance, account.id),
          },
          { field: "difference", from: null, to: book.money(difference, account.id) },
        ],
      },
    ],
    warnings: [],
    table: "account_statements",
    rowIds: [id],
    apply: async () => {
      const values = { statement_balance: balance, status: difference === 0 ? "matched" : "open" };
      saved(
        old
          ? await supabaseAdmin
              .from("account_statements")
              .update(values)
              .match({ id, user_id: userId })
              .select("id")
          : await supabaseAdmin
              .from("account_statements")
              .insert({ ...key, ...values, id })
              .select("id"),
      );
      return { balance_in_app: inApp, difference };
    },
  };
}

// ───────── Collections (Links in the app) ─────────

async function collectionsOf(userId: string) {
  return must(
    await supabaseAdmin
      .from("transaction_links")
      .select("id, title, kind, note, planned_on, members:transaction_link_members(transaction_id)")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(200),
  ).map((c) => ({ ...c, name: c.title }));
}

async function planSaveCollection(a: Args, { userId }: ToolCaller): Promise<PlannedChange> {
  const all = await collectionsOf(userId);
  const row = text(a.collection) ? pick(all, text(a.collection)!, "collection") : null;
  const d = differ(row);
  const title = text(a.title);
  if (!row && !title) throw new ToolError("A new collection needs a title");
  if (title) d.set("title", "name", title);
  if (has(a, "kind")) d.set("kind", "kind", a.kind);
  if (has(a, "note")) d.set("note", "note", text(a.note) ?? null);
  if (has(a, "planned_on")) d.set("planned_on", "date", a.planned_on ?? null);
  const members = new Set(row?.members.map((m) => m.transaction_id));
  const add = ((a.add_transactions as string[]) ?? []).filter((id) => !members.has(id));
  const remove = ((a.remove_transactions as string[]) ?? []).filter((id) => members.has(id));
  const rows =
    add.length || remove.length ? await bookedRows(userId, [...new Set([...add, ...remove])]) : [];
  for (const r of rows) {
    const what = `${r.description ?? ""} · ${r.occurred_on} · ${Number(r.amount).toFixed(2)}`;
    d.changes.push(
      add.includes(r.id)
        ? { field: "member", from: null, to: what }
        : { field: "member", from: what, to: null },
    );
  }
  d.check();
  const id = row?.id ?? crypto.randomUUID();
  return {
    items: [{ title: row?.title ?? title!, details: [], changes: d.changes }],
    warnings: [],
    table: "transaction_links",
    rowIds: [id],
    apply: async () => {
      const columns = d.columns as TablesUpdate<"transaction_links">;
      if (!row) {
        saved(
          await supabaseAdmin
            .from("transaction_links")
            .insert({ ...columns, id, user_id: userId, title: title! })
            .select("id"),
        );
      } else if (Object.keys(columns).length) {
        saved(
          await supabaseAdmin
            .from("transaction_links")
            .update(columns)
            .match({ id, user_id: userId })
            .select("id"),
        );
      }
      if (add.length) {
        // A transaction is in one collection at most: this moves it.
        saved(
          await supabaseAdmin
            .from("transaction_link_members")
            .upsert(
              add.map((transaction_id) => ({ transaction_id, link_id: id })),
              { onConflict: "transaction_id" },
            )
            .select("transaction_id"),
        );
      }
      if (remove.length) {
        saved(
          await supabaseAdmin
            .from("transaction_link_members")
            .delete()
            .eq("link_id", id)
            .in("transaction_id", remove)
            .select("transaction_id"),
        );
      }
      return { id };
    },
  };
}

async function planDeleteCollection(a: Args, { userId }: ToolCaller): Promise<PlannedChange> {
  const row = pick(await collectionsOf(userId), text(a.collection) ?? "", "collection");
  return {
    items: [{ title: row.title, details: [] }],
    warnings: ["no_undo"],
    table: "transaction_links",
    rowIds: [row.id],
    apply: async () => {
      saved(
        await supabaseAdmin
          .from("transaction_links")
          .delete()
          .match({ id: row.id, user_id: userId })
          .select("id"),
      );
      return { deleted: true, note: "Its transactions stay." };
    },
  };
}

const NAME_OR_ID = { type: "string", minLength: 1, description: "Name or id." };
const KINDS = ["purchase", "event", "trip", "other"];

export const SETUP_TOOLS: McpTool[] = [
  {
    name: "list_due_payments",
    title: "Payments that are due",
    description:
      "Payments of recurring rules that are planned but not booked yet, up to a day. bill is an amount that was sent for it.",
    needs: "read",
    properties: { until: { ...DATE, description: "YYYY-MM-DD. Default: today." } },
    run: async (a, { userId }) => {
      const [names, rows] = await Promise.all([
        ownNames(userId),
        duePayments(userId, { until: text(a.until) ?? today() }),
      ]);
      return rows.map((r) => ({
        id: r.id,
        rule: r.rule.name,
        date: r.effective_on,
        type: r.rule.type,
        amount: r.rule.amount ?? r.rule.estimated_amount,
        amount_varies: r.rule.is_variable_amount,
        ...(r.proposed_amount != null && { bill: r.proposed_amount }),
        account: names.get(r.rule.source_account_id) ?? null,
        booked_automatically: r.rule.auto_post,
      }));
    },
  },
  changeTool({
    name: "book_due_payment",
    title: "Book a due payment",
    description:
      "Books one payment from list_due_payments, for example a bill whose amount varies. It counts at once, so only do it when the user told you to.",
    needs: "book",
    properties: {
      payment_id: UUID,
      amount: {
        ...ENTRY_PROPERTIES.amount,
        description: "Default: the rule's amount or the bill.",
      },
      date: { ...DATE, description: "YYYY-MM-DD. Default: the day it is due." },
      description: { ...NAME, maxLength: 500 },
    },
    required: ["payment_id"],
    plan: planBookDue,
  }),
  changeTool({
    name: "skip_due_payments",
    title: "Skip due payments",
    description:
      "Marks payments from list_due_payments as skipped: they will not be booked. Only when the user told you to.",
    needs: "book",
    properties: { payment_ids: IDS },
    required: ["payment_ids"],
    plan: planSkipDue,
  }),
  changeTool({
    name: "settle_iou",
    title: "Write off or cancel an IOU",
    description: `${ASK} Ends an open IOU that nobody pays any more. write_off: what is missing becomes the user's own expense in a category. cancel: nobody owes it. reopen takes a cancellation back. If the money came in, use link_repayments instead.`,
    needs: "full",
    properties: {
      expense_id: UUID,
      how: { type: "string", enum: ["write_off", "cancel", "reopen"] },
      category: { ...NAME_OR_ID, description: "With write_off: name or id." },
      note: { type: "string", maxLength: 500 },
    },
    required: ["expense_id", "how"],
    plan: planSettle,
  }),
  changeTool({
    name: "book_statement_lines",
    title: "Book missing statement lines",
    description:
      "Books missing lines of an imported statement and matches them. Date, amount and account come from the line; what you leave out comes from its suggestion. It counts at once, so only do it when the user told you to book them; otherwise use suggest_statement_entries.",
    needs: "book",
    properties: {
      statement_id: UUID,
      lines: {
        type: "array",
        minItems: 1,
        maxItems: 100,
        items: {
          type: "object",
          properties: {
            line_id: UUID,
            description: { ...NAME, maxLength: 500 },
            category: NAME_OR_ID,
            note: { type: "string", maxLength: 2000, description: "With #tags if wanted." },
            repays: { ...UUID, description: "Money in only: id of the booked expense it repays." },
          },
          required: ["line_id"],
          additionalProperties: false,
        },
      },
    },
    required: ["statement_id", "lines"],
    plan: planBookLines,
  }),
  changeTool({
    name: "decide_statement_lines",
    title: "Match or ignore statement lines",
    description:
      "Decides lines of an imported statement: confirm a probable match, link one line to a transaction from not_on_statement, ignore lines, or reset a decision. Only when the user told you to.",
    needs: "book",
    properties: {
      statement_id: UUID,
      line_ids: { ...IDS, maxItems: 200 },
      decision: { type: "string", enum: ["confirm", "link", "ignore", "reset"] },
      transaction_id: { ...UUID, description: "With link." },
    },
    required: ["statement_id", "line_ids", "decision"],
    plan: planDecideLines,
  }),
  changeTool({
    name: "delete_statement",
    title: "Delete an imported statement",
    description: `${ASK} Deletes an imported statement with its lines and file for good. Transactions booked from it stay.`,
    needs: "full",
    properties: { statement_id: UUID },
    required: ["statement_id"],
    plan: planDeleteStatement,
  }),
  changeTool({
    name: "record_balance",
    title: "Compare an account with the bank",
    description:
      "Records what the bank says an account held at the end of a day and returns the difference to the app. Only with a balance the user gave you. To clear a difference, find the missing entry, or book the rest if the user told you to, then record the balance again.",
    needs: "book",
    properties: { account: NAME_OR_ID, date: DATE, balance: { type: "number" } },
    required: ["account", "date", "balance"],
    plan: planBalance,
  }),
  changeTool({
    name: "save_account",
    title: "Add or change an account",
    description: `${ASK} Adds an account, or with account given changes that one. A changed opening balance shifts every balance since.`,
    needs: "full",
    properties: {
      account: {
        ...NAME_OR_ID,
        description: "Name or id of the one to change. Leave out to add one.",
      },
      name: NAME,
      type: {
        type: "string",
        enum: ["asset", "liability"],
        description: "New ones only. asset (default), or liability for credit cards and debts.",
      },
      currency: { type: "string", description: "New ones only, e.g. EUR. Default: main currency." },
      opening_balance: { type: "number" },
      restore: { type: "boolean", description: "true brings an archived account back." },
    },
    plan: planSaveAccount,
  }),
  changeTool({
    name: "remove_account",
    title: "Archive or delete an account",
    description: `${ASK} Archives an account: its history stays. If it still holds money, say where that goes. With delete it is gone for good, which only works without transactions.`,
    needs: "full",
    properties: {
      account: NAME_OR_ID,
      move_rest_to: { type: "string", description: "Account that gets what is left." },
      book_rest_as: {
        type: "string",
        description: "Or the category in which what is left is spent.",
      },
      description: { type: "string", maxLength: 500, description: "Text of that last entry." },
      delete: { type: "boolean" },
    },
    required: ["account"],
    plan: planRemoveAccount,
  }),
  changeTool({
    name: "save_category",
    title: "Add or change a category",
    description: `${ASK} Adds a category, or with category given changes that one. For budgets of existing ones use set_budgets, for scopes save_scope.`,
    needs: "full",
    properties: {
      category: {
        ...NAME_OR_ID,
        description: "Name or id of the one to change. Leave out to add one.",
      },
      name: NAME,
      group: clearable(NAME_OR_ID),
      savings: { type: "boolean", description: "Keeps what is left at the end of a month." },
      monthly_budget: { type: "number", minimum: 0, description: "New ones only." },
      unspent_goes_to: clearable({
        type: "string",
        description: "Savings category that gets what is left each month.",
      }),
      restore: { type: "boolean", description: "true brings an archived category back." },
    },
    plan: planSaveCategory,
  }),
  changeTool({
    name: "remove_category",
    title: "Archive or delete a category",
    description: `${ASK} Archives a category: its history stays. With delete it is gone for good and its transactions lose their category, so prefer archiving. Also deletes scopes.`,
    needs: "full",
    properties: {
      category: NAME_OR_ID,
      move_rest_to: {
        type: "string",
        description: "Savings only: savings category that gets what it holds.",
      },
      delete: { type: "boolean" },
    },
    required: ["category"],
    plan: planRemoveCategory,
  }),
  changeTool({
    name: "save_category_group",
    title: "Add, rename or delete a category group",
    description: `${ASK} Groups order the categories. Deleting a group keeps its categories.`,
    needs: "full",
    properties: {
      group: { ...NAME_OR_ID, description: "Name or id of an existing one. Leave out to add one." },
      name: NAME,
      kind: {
        type: "string",
        enum: ["income", "expense", "savings"],
        description: "New ones only.",
      },
      delete: { type: "boolean" },
    },
    plan: planGroup,
  }),
  changeTool({
    name: "save_scope",
    title: "Add or change a scope",
    description: `${ASK} A scope collects the costs of one project or trip across categories. Transactions join it with the scope as their category.`,
    needs: "full",
    properties: {
      scope: {
        ...NAME_OR_ID,
        description: "Name or id of the one to change. Leave out to add one.",
      },
      name: NAME,
      funded_by: clearable({
        type: "string",
        description: "Savings category that pays its costs when it is closed.",
      }),
      budget: { type: "number", minimum: 0 },
    },
    plan: planSaveScope,
  }),
  changeTool({
    name: "close_scope",
    title: "Close or reopen a scope",
    description: `${ASK} Closing moves what the scope cost out of the savings category that funds it. Reopening takes that back.`,
    needs: "full",
    properties: {
      scope: NAME_OR_ID,
      reopen: { type: "boolean" },
      note: { type: "string", maxLength: 500 },
    },
    required: ["scope"],
    plan: planCloseScope,
  }),
  {
    name: "list_collections",
    title: "Collections of transactions",
    description:
      "Transactions the user grouped because they belong together, such as a trip. The app calls them Links. They are not repayment links.",
    needs: "read",
    properties: {},
    run: async (_a, { userId }) =>
      (await collectionsOf(userId)).map(({ id, title, kind, note, planned_on, members }) => ({
        id,
        title,
        kind,
        note,
        planned_on,
        transaction_ids: members.map((m) => m.transaction_id),
      })),
  },
  changeTool({
    name: "save_collection",
    title: "Add or change a collection",
    description: `${ASK} Adds a collection of transactions (Links in the app), or with collection given changes that one. A transaction is in one collection at most; adding it here moves it.`,
    needs: "full",
    properties: {
      collection: {
        ...NAME_OR_ID,
        description: "Title or id of an existing one. Leave out to add one.",
      },
      title: NAME,
      kind: { type: "string", enum: KINDS },
      note: clearable({ type: "string", maxLength: 2000 }),
      planned_on: clearable(DATE),
      add_transactions: { ...IDS, maxItems: 200 },
      remove_transactions: { ...IDS, maxItems: 200 },
    },
    plan: planSaveCollection,
  }),
  changeTool({
    name: "delete_collection",
    title: "Delete a collection",
    description: `${ASK} Deletes a collection for good. Its transactions stay.`,
    needs: "full",
    properties: { collection: NAME_OR_ID },
    required: ["collection"],
    plan: planDeleteCollection,
  }),
];
