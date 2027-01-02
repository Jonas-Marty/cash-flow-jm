// Server-only: what the chat shares with agents that connect over MCP.
//
// The tools are the same code (mcp.server.ts) and name the user in every query; the
// user id comes from the session. The chat reads and proposes on its own. What changes
// the books goes onto a card, and only the user's press on it (bookFromChat,
// linkFromChat, changeFromChat) writes.

import { fromJsonSchema } from "@modelcontextprotocol/server";

import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { changeSeen, type PreparedBooking } from "@/lib/ai/chatActions";
import type { AssistantAction } from "@/lib/ai/types";
import { log } from "@/lib/logger";
import type { ToolDef } from "./ai.server";
import { bookEntry, MCP_TOOLS, prepareEntry } from "./mcp.server";
import { applyPlan } from "./mcpChanges.server";
import {
  ENTRY_PROPERTIES,
  ENTRY_REQUIRED,
  ToolError,
  type Args,
  type ToolCaller,
} from "./mcpShared.server";

/** Shown as the sender of what the chat puts into Pending. */
const SENDER = "AI chat";

const caller = (userId: string, access: ToolCaller["access"]): ToolCaller => ({
  userId,
  tokenId: null,
  tokenName: SENDER,
  access,
});

const OPEN_PENDING: AssistantAction = { kind: "open_pending", label: "Open Pending" };

/** MCP tools the chat uses as they are, and the button a successful call puts below the reply. */
const SHARED: Record<string, (args: Args) => AssistantAction | undefined> = {
  get_month_budgets: () => undefined,
  list_open_ious: () => undefined,
  list_pending: () => undefined,
  list_statements: () => undefined,
  get_statement: () => undefined,
  list_due_payments: () => undefined,
  list_collections: () => undefined,
  propose_transaction: () => OPEN_PENDING,
  suggest_statement_entries: (a) => ({
    kind: "open_statement",
    label: "Open statement import",
    import_id: String(a.statement_id),
  }),
};

const DESCRIPTIONS: Record<string, string> = {
  delete_transactions:
    "Deletes booked entries for good, with their attachments and repayment links, and changes account balances. There is no undo. Only when the user asked to delete; to correct an entry use update_transaction instead.",
  propose_transaction:
    "Put one entry into Pending, where the user confirms or rejects it. Nothing is booked. Call it once per entry. Use it when the user wants several entries added, or wants to look at them later. For a single purchase the user describes use prepare_add_transaction.",
};

const object = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});

/** A tool whose arguments are checked and whose expected errors go back to the model. */
function chatTool(
  name: string,
  description: string,
  parameters: Record<string, unknown>,
  run: (args: Args, userId: string) => Promise<{ data: unknown; action?: AssistantAction }>,
): ToolDef {
  const schema = fromJsonSchema<Args>(parameters as never);
  return {
    name,
    description,
    parameters,
    exec: async (raw, _sb, userId) => {
      const checked = await schema["~standard"].validate(raw);
      if (checked.issues) {
        return { ok: false, error: checked.issues.map((i) => i.message).join("; ") };
      }
      try {
        return { ok: true, ...(await run(checked.value, userId)) };
      } catch (e) {
        if (e instanceof ToolError) return { ok: false, error: e.message };
        log.error({ event: "chat.tool_error", userId, tool: name, err: e });
        return { ok: false, error: "Something went wrong in Cash-Flow" };
      }
    },
  };
}

/** In the chat the card asks, not the model. */
const ON_CARD =
  "Shows a card with what would change and a button. Nothing happens until the user presses it, and you are not told when they do; do not ask for a yes in words as well. ";
const ASKS = /^Risky: [^.]*\.\s*|\s*Ask first if [^.]*\./g;

const LINK = MCP_TOOLS.find((t) => t.name === "link_repayments")!;

export function chatTools(): ToolDef[] {
  const shared = MCP_TOOLS.filter((t) => t.name in SHARED).map((t) =>
    chatTool(
      t.name,
      DESCRIPTIONS[t.name] ?? t.description,
      object(t.properties, t.required),
      async (args, userId) => ({
        data: await t.run(args, caller(userId, "propose")),
        action: SHARED[t.name](args),
      }),
    ),
  );
  const changes = MCP_TOOLS.flatMap(({ plan, ...t }) =>
    plan
      ? chatTool(
          t.name,
          ON_CARD + (DESCRIPTIONS[t.name] ?? t.description.replace(ASKS, "")),
          object(t.properties, t.required),
          async (args, userId) => {
            const { items, warnings } = await plan(args, caller(userId, "full"));
            return {
              data: { status: "the card waits for the user; nothing has changed yet", items },
              action: {
                kind: "apply_changes",
                label: "Apply",
                changes: [
                  {
                    id: crypto.randomUUID(),
                    tool: t.name,
                    args: JSON.stringify(args),
                    items,
                    warnings,
                  },
                ],
              },
            };
          },
        )
      : [],
  );
  return [
    ...shared,
    ...changes,
    chatTool(
      "prepare_booking",
      "Show a card with entries and a button that books them. Nothing is booked until the user presses it, and you are not told when they do. Use it when the user asked to book; put all entries into one call.",
      object(
        {
          entries: {
            type: "array",
            minItems: 1,
            maxItems: 50,
            items: object(ENTRY_PROPERTIES, ENTRY_REQUIRED),
          },
        },
        ["entries"],
      ),
      async (a, userId) => {
        const entries: PreparedBooking[] = [];
        for (const args of a.entries as Args[]) {
          const { entry, repays, reimbursable, summary } = await prepareEntry(args, userId).catch(
            (e: unknown) => {
              if (!(e instanceof ToolError)) throw e;
              throw new ToolError(`No card shown. "${String(args.description)}": ${e.message}`);
            },
          );
          if (repays && !repays.booked) {
            throw new ToolError(
              "No card shown. repays: this expense still waits in Pending. Use propose_transaction for the repayment.",
            );
          }
          entries.push({
            id: crypto.randomUUID(),
            // The schema allows nothing nested in an entry.
            args: args as PreparedBooking["args"],
            type: summary.type,
            amount: summary.amount,
            currency: summary.currency,
            date: summary.date,
            account: summary.account,
            to_account: summary.to_account,
            category: summary.category,
            description: summary.description ?? null,
            note: entry.note ?? null,
            received: args.received_amount != null ? String(args.received_amount) : null,
            person: reimbursable.reimbursable_counterparty,
            repays: repays ? (repays.description ?? "") : null,
          });
        }
        return {
          data: { status: "the card waits for the user; nothing is booked yet", entries },
          action: { kind: "book_entries", label: "Book", entries },
        };
      },
    ),
    chatTool(
      "link_repayments",
      "Say which incomes that already exist pay back an expense. Entries still in Pending are noted at once and linked when the user confirms them. For booked incomes a card with a button appears, and they are linked when the user presses it. For new entries use repays in propose_transaction or prepare_booking instead.",
      object(LINK.properties, LINK.required),
      async (a, userId) => {
        const ids = [...new Set(a.income_ids as string[])];
        const { data: booked, error } = await supabaseAdmin
          .from("transactions")
          .select("id, description, occurred_on, amount, type")
          .eq("user_id", userId)
          .in("id", ids);
        if (error) throw new Error(error.message);
        const bookedIds = new Set(booked.map((b) => b.id));
        const waiting = ids.filter((id) => !bookedIds.has(id));
        const noteWaiting = async () =>
          waiting.length
            ? LINK.run({ ...a, income_ids: waiting }, caller(userId, "propose"))
            : null;
        if (booked.length === 0) return { data: await noteWaiting(), action: OPEN_PENDING };
        // Everything is checked before the first link is noted.
        if (booked.some((b) => b.type !== "income")) {
          throw new ToolError("Only an income can repay an expense");
        }
        const { data: expense, error: expError } = await supabaseAdmin
          .from("transactions")
          .select("description")
          .match({ id: String(a.expense_id), user_id: userId, type: "expense" })
          .maybeSingle();
        if (expError) throw new Error(expError.message);
        if (!expense) {
          throw new ToolError("No booked expense with this id. The user has to confirm it first.");
        }
        return {
          data: {
            pending: await noteWaiting(),
            booked: "the card waits for the user; these are not linked yet",
          },
          action: {
            kind: "link_booked",
            label: "Link",
            expense_id: String(a.expense_id),
            expense: expense.description ?? "",
            incomes: booked.map((b) => ({
              id: b.id,
              description: b.description,
              date: b.occurred_on,
              amount: Number(b.amount),
            })),
          },
        };
      },
    ),
  ];
}

export interface ChatWriteResult {
  id: string;
  ok: boolean;
  /** Booked, but the expense it should repay had nothing left open. */
  unlinked?: boolean;
  error?: string;
}

/** Books the entries of a card the user pressed. A second press finds them booked. */
export async function bookFromChat(
  userId: string,
  entries: { id: string; args: Args }[],
): Promise<ChatWriteResult[]> {
  const { data: existing, error } = await supabaseAdmin
    .from("transactions")
    .select("id")
    .eq("user_id", userId)
    .in(
      "id",
      entries.map((e) => e.id),
    );
  if (error) throw new Error(error.message);
  const had = new Set(existing.map((r) => r.id));
  const failed = (id: string, e: unknown): ChatWriteResult => {
    if (!(e instanceof ToolError)) log.error({ event: "chat.book_failed", userId, err: e });
    return {
      id,
      ok: false,
      error: e instanceof ToolError ? e.message : "Something went wrong in Cash-Flow",
    };
  };
  const schema = fromJsonSchema<Args>(object(ENTRY_PROPERTIES, ENTRY_REQUIRED) as never);

  const results: ChatWriteResult[] = [];
  const ready: { id: string; prepared: Awaited<ReturnType<typeof prepareEntry>> }[] = [];
  // All are checked before the first is booked: two alike on one card are both meant.
  for (const { id, args } of entries) {
    if (had.has(id)) {
      results.push({ id, ok: true });
      continue;
    }
    try {
      const checked = await schema["~standard"].validate(args);
      if (checked.issues) throw new ToolError(checked.issues.map((i) => i.message).join("; "));
      ready.push({ id, prepared: await prepareEntry(checked.value, userId) });
    } catch (e) {
      results.push(failed(id, e));
    }
  }
  for (const { id, prepared } of ready) {
    try {
      const { linked } = await bookEntry(prepared, caller(userId, "book"), id);
      results.push({ id, ok: true, unlinked: linked === 0 });
    } catch (e) {
      results.push(failed(id, e));
    }
  }
  return results;
}

/** Links the booked incomes of a card the user pressed. */
export async function linkFromChat(
  userId: string,
  expenseId: string,
  incomeIds: string[],
): Promise<ChatWriteResult[]> {
  try {
    const { results } = (await LINK.run(
      { expense_id: expenseId, income_ids: incomeIds },
      caller(userId, "book"),
    )) as { results: { id: string; error?: string }[] };
    return results.map((r) => ({ id: r.id, ok: !r.error, error: r.error }));
  } catch (e) {
    if (!(e instanceof ToolError)) throw e;
    return incomeIds.map((id) => ({ id, ok: false, error: e.message }));
  }
}

/** Changes carried out before, so that a second press does nothing. */
async function changesDone(userId: string, ids: string[]): Promise<Set<string>> {
  const { data, error } = await supabaseAdmin
    .from("audit_logs")
    .select("metadata")
    .eq("user_id", userId)
    .in("metadata->>change_id", ids);
  if (error) throw new Error(error.message);
  return new Set(data.map((r) => (r.metadata as { change_id: string }).change_id));
}

/** Carries out the changes of a card the user pressed, if they still are what the card showed. */
export async function changeFromChat(
  userId: string,
  changes: { id: string; tool: string; args: string; seen: string }[],
): Promise<ChatWriteResult[]> {
  const done = await changesDone(
    userId,
    changes.map((c) => c.id),
  );
  const results: ChatWriteResult[] = [];
  for (const { id, tool: name, args, seen } of changes) {
    if (done.has(id)) {
      results.push({ id, ok: true });
      continue;
    }
    try {
      const tool = MCP_TOOLS.find((t) => t.name === name);
      if (!tool?.plan) throw new ToolError("No such action");
      const schema = fromJsonSchema<Args>(object(tool.properties, tool.required) as never);
      const checked = await schema["~standard"].validate(JSON.parse(args));
      if (checked.issues) throw new ToolError(checked.issues.map((i) => i.message).join("; "));
      const who = caller(userId, "full");
      const plan = await tool.plan(checked.value, who);
      if (changeSeen(plan) !== seen) {
        throw new ToolError("This changed in the meantime. Ask the assistant again.");
      }
      const result = await applyPlan(name, plan, who, { change_id: id });
      // Confirming Pending books each entry by itself, so one can fail alone.
      const failed = (result as { results?: { error?: string }[] }).results?.find((r) => r.error);
      results.push({ id, ok: !failed, error: failed?.error });
    } catch (e) {
      if (!(e instanceof ToolError)) log.error({ event: "chat.change_failed", userId, err: e });
      results.push({
        id,
        ok: false,
        error: e instanceof ToolError ? e.message : "Something went wrong in Cash-Flow",
      });
    }
  }
  return results;
}
