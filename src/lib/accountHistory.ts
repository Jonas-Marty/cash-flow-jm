import { supabase } from "@/integrations/supabase/client";

/** One posted entry, signed from the account's point of view. */
export interface HistoryTx {
  id: string;
  occurred_on: string;
  type: "expense" | "income" | "transfer";
  description: string | null;
  amount: number;
  category: string | null;
  /** The other side of a transfer. */
  other_account: string | null;
}

/** A pending confirmation or a due recurring occurrence that is not posted yet. */
export interface HistoryUnposted {
  kind: "pending" | "recurring";
  id: string;
  occurred_on: string;
  description: string | null;
  amount: number;
}

export interface HistoryStatement {
  id: string;
  as_of: string;
  statement_balance: number;
  source: string;
  status: string;
}

/** What `account_history(p_account_id, p_from, p_to)` returns. */
export interface AccountHistoryData {
  opening_balance: number;
  /** Posted balance at the end of the day before `from`. */
  start_balance: number;
  has_older: boolean;
  transactions: HistoryTx[];
  /** Every unposted item up to `to`, also those before `from`. */
  unposted: HistoryUnposted[];
  statements: HistoryStatement[];
}

export async function fetchAccountHistory(
  accountId: string,
  from: string,
  to: string,
): Promise<AccountHistoryData | null> {
  const { data, error } = await supabase.rpc("account_history", {
    p_account_id: accountId,
    p_from: from,
    p_to: to,
  });
  if (error) throw error;
  if (!data) return null;
  const d = data as unknown as AccountHistoryData;
  const num = (v: unknown) => Number(v ?? 0);
  return {
    opening_balance: num(d.opening_balance),
    start_balance: num(d.start_balance),
    has_older: !!d.has_older,
    transactions: (d.transactions ?? []).map((t) => ({ ...t, amount: num(t.amount) })),
    unposted: (d.unposted ?? []).map((u) => ({ ...u, amount: num(u.amount) })),
    statements: (d.statements ?? []).map((s) => ({
      ...s,
      statement_balance: num(s.statement_balance),
    })),
  };
}

export interface HistoryDay {
  date: string;
  transactions: HistoryTx[];
  /** Unposted items dated this day (they carry the ⚠). */
  unposted: HistoryUnposted[];
  /** Sum of this day's posted entries. */
  net: number;
  /** Posted balance at the end of the day. */
  balance: number;
  /** Every unposted item dated on or before this day, and their sum. */
  unpostedUpTo: HistoryUnposted[];
  unpostedTotal: number;
  /** Bank balance recorded for this day, if any. */
  statement: HistoryStatement | null;
  /** statement − balance; null without a statement. */
  diff: number | null;
  /** The bank differs here, and the previous recorded statement matched (or there was none). */
  divergesHere: boolean;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * One row per day that has a posted entry, an unposted item or a recorded bank
 * balance, newest first. Balances are posted-only, like `account_balances`.
 */
export function buildHistoryDays(data: AccountHistoryData, from: string): HistoryDay[] {
  const dates = new Set<string>();
  for (const t of data.transactions) dates.add(t.occurred_on);
  for (const u of data.unposted) if (u.occurred_on >= from) dates.add(u.occurred_on);
  for (const s of data.statements) dates.add(s.as_of);

  const unposted = [...data.unposted].sort((a, b) => a.occurred_on.localeCompare(b.occurred_on));
  let balance = data.start_balance;
  let previousMatched = true;
  const days: HistoryDay[] = [];
  for (const date of [...dates].sort()) {
    const transactions = data.transactions.filter((t) => t.occurred_on === date);
    const net = round2(transactions.reduce((s, t) => s + t.amount, 0));
    balance = round2(balance + net);
    const unpostedUpTo = unposted.filter((u) => u.occurred_on <= date);
    // Several statements on one day (different sources): the most recently updated is listed first.
    const statement = data.statements.find((s) => s.as_of === date) ?? null;
    const diff = statement ? round2(statement.statement_balance - balance) : null;
    const differs = diff !== null && Math.abs(diff) >= 0.005;
    days.push({
      date,
      transactions,
      unposted: unposted.filter((u) => u.occurred_on === date),
      net,
      balance,
      unpostedUpTo,
      unpostedTotal: round2(unpostedUpTo.reduce((s, u) => s + u.amount, 0)),
      statement,
      diff,
      divergesHere: differs && previousMatched,
    });
    if (statement) previousMatched = !differs;
  }
  return days.reverse();
}
