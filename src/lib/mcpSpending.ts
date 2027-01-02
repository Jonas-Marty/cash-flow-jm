export type SpendingGroup = "category" | "account" | "month" | "day";

export interface SpendingRow {
  amount: number | string;
  /** The value in the main currency; null when the entry is already in it. */
  base_amount: number | string | null;
  type: "expense" | "income";
  occurred_on: string;
  category_id: string | null;
  source_account_id: string | null;
}

/** Expenses and income per group. Time groups run oldest first, the others by expenses. */
export function sumSpending(
  rows: SpendingRow[],
  groupBy: SpendingGroup,
  names: ReadonlyMap<string, string>,
) {
  const groups = new Map<
    string,
    { name: string; expenses: number; income: number; count: number }
  >();
  for (const r of rows) {
    const id = groupBy === "category" ? r.category_id : r.source_account_id;
    const key =
      groupBy === "day"
        ? r.occurred_on
        : groupBy === "month"
          ? r.occurred_on.slice(0, 7)
          : (id ?? "");
    const byTime = groupBy === "day" || groupBy === "month";
    let g = groups.get(key);
    if (!g) {
      const name = byTime ? key : (names.get(key) ?? "(none)");
      groups.set(key, (g = { name, expenses: 0, income: 0, count: 0 }));
    }
    const cents = Math.round(Number(r.base_amount ?? r.amount) * 100);
    if (r.type === "expense") g.expenses += cents;
    else g.income += cents;
    g.count++;
  }
  return [...groups.entries()]
    .sort(([ka, a], [kb, b]) =>
      groupBy === "day" || groupBy === "month"
        ? ka.localeCompare(kb)
        : b.expenses - a.expenses || a.name.localeCompare(b.name),
    )
    .map(([, g]) => ({ ...g, expenses: g.expenses / 100, income: g.income / 100 }));
}
