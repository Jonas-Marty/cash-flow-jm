import { baseAmount } from "@/lib/baseValues";
import type { Transaction } from "@/lib/finance";

/**
 * What the card view shows as one row: a transaction, or a split group with
 * all of its legs (the group row expands to show them).
 */
export type CardUnit =
  | { kind: "single"; key: string; tx: Transaction }
  | { kind: "group"; key: string; groupId: string; txs: Transaction[] };

/**
 * Rows for the card view, in the order of `sorted`. A split group appears once,
 * where its first leg is, and carries every leg — so a window over these units
 * never cuts a group in half. One pass plus one index, instead of scanning
 * each day's rows for every group.
 */
export function buildCardUnits(sorted: Transaction[]): CardUnit[] {
  const legs = new Map<string, Transaction[]>();
  for (const t of sorted) {
    if (!t.split_group_id) continue;
    const arr = legs.get(t.split_group_id);
    if (arr) arr.push(t);
    else legs.set(t.split_group_id, [t]);
  }
  const seen = new Set<string>();
  const units: CardUnit[] = [];
  for (const t of sorted) {
    const gid = t.split_group_id;
    if (!gid) {
      units.push({ kind: "single", key: t.id, tx: t });
    } else if (!seen.has(gid)) {
      seen.add(gid);
      units.push({ kind: "group", key: `g-${gid}`, groupId: gid, txs: legs.get(gid)! });
    }
  }
  return units;
}

export function unitDate(u: CardUnit): string {
  return u.kind === "single" ? u.tx.occurred_on : u.txs[0].occurred_on;
}

/**
 * Day sections for the card view: consecutive units with the same date share
 * one card. Sorts that are not by date get a single section ("__flat__").
 */
export function groupUnitsByDate(units: CardUnit[], byDate: boolean): [string, CardUnit[]][] {
  if (!byDate) return units.length ? [["__flat__", units]] : [];
  const out: [string, CardUnit[]][] = [];
  for (const u of units) {
    const d = unitDate(u);
    const last = out[out.length - 1];
    if (last && last[0] === d) last[1].push(u);
    else out.push([d, [u]]);
  }
  return out;
}

export interface CurrencyTotal {
  code: string;
  income: number;
  expense: number;
  /** Income minus expense. */
  net: number;
  /** Bookings in the sum. */
  count: number;
}

/**
 * What a set of bookings adds up to, main currency first. Transfers move money
 * between own accounts and are left out. A foreign booking counts at its stored
 * value; one without a value yet keeps its own currency instead of being added
 * 1:1.
 */
export function sumTransactions(
  txs: Pick<Transaction, "type" | "amount" | "base_amount" | "source_account_id">[],
  currencyOf: (accountId: string) => string | undefined,
  mainCurrency: string,
): CurrencyTotal[] {
  // Whole cents, so long lists don't collect rounding errors.
  const cents = new Map<string, { income: number; expense: number; count: number }>();
  for (const t of txs) {
    if (t.type === "transfer") continue;
    const code =
      t.base_amount != null ? mainCurrency : (currencyOf(t.source_account_id) ?? mainCurrency);
    const c = cents.get(code) ?? { income: 0, expense: 0, count: 0 };
    c[t.type] += Math.round(baseAmount(t) * 100);
    c.count += 1;
    cents.set(code, c);
  }
  return Array.from(cents, ([code, { income, expense, count }]) => ({
    code,
    income: income / 100,
    expense: expense / 100,
    net: (income - expense) / 100,
    count,
  })).sort((a, b) =>
    a.code === mainCurrency ? -1 : b.code === mainCurrency ? 1 : a.code.localeCompare(b.code),
  );
}

/**
 * The ids a click with Shift held covers: everything in `order` from the last
 * clicked row to the clicked one. Either may stand for several ids (a split
 * group). Just the clicked ids when the last clicked row is no longer listed.
 */
export function rangeIds(order: string[], lastClicked: string[], clicked: string[]): string[] {
  const positions = (ids: string[]) => ids.map((id) => order.indexOf(id)).filter((i) => i >= 0);
  const from = positions(lastClicked);
  const to = positions(clicked);
  if (from.length === 0 || to.length === 0) return clicked;
  return order.slice(Math.min(...from, ...to), Math.max(...from, ...to) + 1);
}
