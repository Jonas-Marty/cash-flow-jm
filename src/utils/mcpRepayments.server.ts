// Server-only: money paid back, for the tools in mcp.server.ts. Every query names the user.

import { supabaseAdmin } from "@/integrations/supabase/client.server";

/** An expense that an income can repay: booked, or still waiting in Pending. */
export interface RepaidExpense {
  id: string;
  booked: boolean;
  /** The pending row it is, or was before it was confirmed. */
  pendingId: string | null;
  amount: number;
  description: string | null;
  accountId: string;
  categoryId: string | null;
  /** What is left after the repayments linked so far, booked or pending. */
  open: number;
}

const cents = (n: number) => Math.round(n * 100) / 100;

async function rowsOf<T>(
  query: PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
): Promise<T[]> {
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return data ?? [];
}

/** The amount booked repayments cover, per expense. */
export async function repaidAmounts(userId: string, expenseIds: string[]) {
  const repaid = new Map<string, number>();
  for (let i = 0; i < expenseIds.length; i += 50) {
    const links = await rowsOf(
      supabaseAdmin
        .from("transaction_reimbursements")
        .select("original_transaction_id, amount")
        .eq("user_id", userId)
        .in("original_transaction_id", expenseIds.slice(i, i + 50)),
    );
    for (const l of links) {
      const sum = (repaid.get(l.original_transaction_id) ?? 0) + Number(l.amount);
      repaid.set(l.original_transaction_id, cents(sum));
    }
  }
  return repaid;
}

/** Finds the expense, or says why an income cannot repay it. */
export async function findRepaidExpense(
  userId: string,
  id: string,
): Promise<RepaidExpense | string> {
  const [[booked], [pending]] = await Promise.all([
    rowsOf(
      supabaseAdmin
        .from("transactions")
        .select(
          "id, type, amount, description, source_account_id, category_id, reimbursable_status",
        )
        .match({ id, user_id: userId }),
    ),
    rowsOf(
      supabaseAdmin
        .from("pending_transactions")
        .select(
          "id, type, status, amount, description, source_account_id, category_id, confirmed_transaction_id",
        )
        .match({ id, user_id: userId }),
    ),
  ]);
  if (pending?.status === "confirmed" && pending.confirmed_transaction_id) {
    return findRepaidExpense(userId, pending.confirmed_transaction_id);
  }
  const row = booked ?? pending;
  if (!row || pending?.status === "rejected") return "No such expense";
  if (row.type !== "expense") return "Only an expense can be repaid";
  if (booked?.reimbursable_status && booked.reimbursable_status !== "open") {
    return `This expense is already ${booked.reimbursable_status.replace("_", " ")}`;
  }
  const [origin] = booked
    ? await rowsOf(
        supabaseAdmin
          .from("pending_transactions")
          .select("id")
          .match({ user_id: userId, confirmed_transaction_id: id })
          .limit(1),
      )
    : [pending];
  const refs = [
    ...(booked ? [`repays_transaction_id.eq.${id}`] : []),
    ...(origin ? [`repays_pending_id.eq.${origin.id}`] : []),
  ];
  // Not linked yet: repayments that wait themselves, and for an expense that still waits
  // also those confirmed before it.
  const waiting = await rowsOf(
    supabaseAdmin
      .from("pending_transactions")
      .select("amount")
      .eq("user_id", userId)
      .in("status", booked ? ["pending"] : ["pending", "confirmed"])
      .or(refs.join(",")),
  );
  const repaid = booked ? ((await repaidAmounts(userId, [id])).get(id) ?? 0) : 0;
  const open = Number(row.amount) - repaid - waiting.reduce((sum, r) => sum + Number(r.amount), 0);
  return {
    id,
    booked: !!booked,
    pendingId: origin?.id ?? null,
    amount: Number(row.amount),
    description: row.description,
    accountId: row.source_account_id,
    categoryId: row.category_id,
    open: Math.max(0, cents(open)),
  };
}

/** Columns that tie a pending income to the expense it repays. */
export const repaysColumns = (expense: RepaidExpense) => ({
  repays_transaction_id: expense.booked ? expense.id : null,
  repays_pending_id: expense.booked ? null : expense.id,
});

/** Links two booked entries. Returns the linked amount; 0 when nothing could be linked. */
export async function linkBooked(userId: string, expenseId: string, incomeId: string) {
  const { data, error } = await supabaseAdmin.rpc("link_repayment", {
    p_user_id: userId,
    p_original_id: expenseId,
    p_settling_id: incomeId,
  });
  if (error) throw new Error(error.message);
  return Number(data);
}

export interface LinkResult {
  id: string;
  linked?: number | "when confirmed";
  error?: string;
}

/** Ties incomes that exist already to an expense. */
export async function linkExisting(
  userId: string,
  expense: RepaidExpense,
  incomeIds: string[],
  mayChangeBooked: boolean,
): Promise<LinkResult[]> {
  const ids = [...new Set(incomeIds)];
  const [booked, pending, accounts] = await Promise.all([
    rowsOf(
      supabaseAdmin
        .from("transactions")
        .select("id, type, source_account_id")
        .eq("user_id", userId)
        .in("id", ids),
    ),
    rowsOf(
      supabaseAdmin
        .from("pending_transactions")
        .select("id, type, amount, source_account_id, repays_transaction_id, repays_pending_id")
        .eq("user_id", userId)
        .eq("status", "pending")
        .in("id", ids),
    ),
    rowsOf(supabaseAdmin.from("accounts").select("id, currency_code").eq("user_id", userId)),
  ]);
  const currency = new Map(accounts.map((a) => [a.id, a.currency_code]));
  const results: LinkResult[] = [];
  let open = expense.open;
  for (const id of ids) {
    const waiting = pending.find((r) => r.id === id);
    const row = waiting ?? booked.find((r) => r.id === id);
    const refuse = (error: string) => results.push({ id, error });
    if (!row) refuse("No such entry");
    else if (row.type !== "income") refuse("Only an income can repay an expense");
    else if (currency.get(row.source_account_id) !== currency.get(expense.accountId)) {
      refuse("The expense is in another currency");
    } else if (waiting) {
      if (waiting.repays_transaction_id || waiting.repays_pending_id) {
        const same =
          waiting.repays_transaction_id === expense.id ||
          (waiting.repays_pending_id && waiting.repays_pending_id === expense.pendingId);
        if (same) results.push({ id, linked: "when confirmed" });
        else refuse("It repays another expense already; the user can remove that link in Pending");
        continue;
      }
      if (open <= 0) {
        refuse("Nothing is left open on the expense");
        continue;
      }
      const { error } = await supabaseAdmin
        .from("pending_transactions")
        .update(repaysColumns(expense))
        .match({ id, user_id: userId, status: "pending" });
      if (error) throw new Error(error.message);
      open = cents(open - Number(waiting.amount));
      results.push({ id, linked: "when confirmed" });
    } else if (!mayChangeBooked) {
      refuse('This entry is booked; linking it needs a token with "Read and book"');
    } else if (!expense.booked) {
      refuse("The expense still waits in Pending; the user has to confirm it first");
    } else {
      const linked = await linkBooked(userId, expense.id, id);
      if (linked > 0) results.push({ id, linked });
      else refuse("Not linked: it repays something already, or nothing is left open");
    }
  }
  return results;
}
