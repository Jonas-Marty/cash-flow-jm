import { expect, it } from "vitest";
import { sumSpending, type SpendingRow } from "./mcpSpending";

const row = (over: Partial<SpendingRow>): SpendingRow => ({
  amount: 10,
  base_amount: null,
  type: "expense",
  occurred_on: "2026-12-31",
  category_id: "food",
  source_account_id: "bank",
  ...over,
});
const names = new Map([["food", "Food"]]);

it("keeps refunds apart from expenses and uses the value in the main currency", () => {
  const rows = [
    row({ amount: 0.1 }),
    row({ amount: 0.2 }),
    row({ amount: 100, base_amount: 94.5 }),
    row({ type: "income", amount: 5 }),
    row({ category_id: null, amount: 1 }),
  ];
  expect(sumSpending(rows, "category", names)).toEqual([
    { name: "Food", expenses: 94.8, income: 5, count: 4 },
    { name: "(none)", expenses: 1, income: 0, count: 1 },
  ]);
});

it("runs months oldest first", () => {
  const rows = [row({ occurred_on: "2027-01-01" }), row({ amount: 1 })];
  expect(sumSpending(rows, "month", names).map((g) => g.name)).toEqual(["2026-12", "2027-01"]);
});
