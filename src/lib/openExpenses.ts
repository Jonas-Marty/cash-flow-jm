import type { SupabaseClient } from "@supabase/supabase-js";

import { pagedRows } from "@/lib/pagedRows";

/** An expense the user still gets money back for. */
export interface OpenExpense {
  id: string;
  description: string;
  occurred_on: string;
  amount: number;
  /** Not repaid yet, and not claimed by a repayment waiting in Pending. */
  open: number;
  /** Who owes it, as the user typed it. */
  counterparty: string | null;
  category_id: string | null;
  currency: string;
  /** What each repayment so far paid. */
  repaid: number[];
}

const cents = (n: number) => Math.round(n * 100) / 100;

async function all<T>(
  page: (
    from: number,
    to: number,
  ) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
): Promise<T[]> {
  const { rows, error } = await pagedRows<T>(page, Infinity);
  if (error) throw new Error(error.message);
  return rows;
}

/**
 * The user's expenses marked as reimbursable that are still open, newest first.
 * Runs in the browser and on the server, where the admin client sees every user:
 * each query names the user.
 */
export async function loadOpenExpenses(sb: SupabaseClient, userId: string): Promise<OpenExpense[]> {
  const expenses = await all<{
    id: string;
    description: string | null;
    occurred_on: string;
    amount: number | string;
    reimbursable_counterparty: string | null;
    category_id: string | null;
    source_account_id: string;
  }>((from, to) =>
    sb
      .from("transactions")
      .select(
        "id, description, occurred_on, amount, reimbursable_counterparty, category_id, source_account_id",
      )
      .eq("user_id", userId)
      .eq("type", "expense")
      .eq("is_reimbursable", true)
      .eq("reimbursable_status", "open")
      .order("occurred_on", { ascending: false })
      .order("id")
      .range(from, to),
  );
  if (expenses.length === 0) return [];

  const [links, waiting, { data: accounts, error }] = await Promise.all([
    all<{ original_transaction_id: string; amount: number | string }>((from, to) =>
      sb
        .from("transaction_reimbursements")
        .select("original_transaction_id, amount")
        .eq("user_id", userId)
        .order("id")
        .range(from, to),
    ),
    all<{ repays_transaction_id: string; amount: number | string }>((from, to) =>
      sb
        .from("pending_transactions")
        .select("repays_transaction_id, amount")
        .eq("user_id", userId)
        .eq("status", "pending")
        .not("repays_transaction_id", "is", null)
        .order("id")
        .range(from, to),
    ),
    sb.from("accounts").select("id, currency_code").eq("user_id", userId),
  ]);
  if (error) throw new Error(error.message);
  const currency = new Map((accounts ?? []).map((a) => [a.id, a.currency_code as string]));
  const repaid = new Map<string, number[]>();
  for (const l of links) {
    const list = repaid.get(l.original_transaction_id) ?? [];
    repaid.set(l.original_transaction_id, [...list, Number(l.amount)]);
  }
  const claimed = new Map<string, number>();
  for (const w of waiting) {
    claimed.set(
      w.repays_transaction_id,
      (claimed.get(w.repays_transaction_id) ?? 0) + Number(w.amount),
    );
  }
  return expenses
    .map((e) => {
      const paid = repaid.get(e.id) ?? [];
      const open = Number(e.amount) - paid.reduce((a, b) => a + b, 0) - (claimed.get(e.id) ?? 0);
      return {
        id: e.id,
        description: e.description?.trim() ?? "",
        occurred_on: e.occurred_on,
        amount: Number(e.amount),
        open: Math.max(0, cents(open)),
        counterparty: e.reimbursable_counterparty?.trim() || null,
        category_id: e.category_id,
        currency: currency.get(e.source_account_id) ?? "",
        repaid: paid,
      };
    })
    .filter((e) => e.open > 0);
}
