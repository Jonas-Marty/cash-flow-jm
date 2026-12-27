import { beforeEach, describe, expect, it, vi } from "vitest";
import { fetchCategoryMonthRows, setCategoryBudget } from "@/lib/finance";
import { startIncomeNextMonth, startIncomeThisMonth } from "@/lib/onboarding";

vi.mock("@/lib/finance", async (original) => ({
  ...(await original<typeof import("@/lib/finance")>()),
  fetchCategoryMonthRows: vi.fn(),
  setCategoryBudget: vi.fn(),
}));

const today = new Date(2026, 11, 26);
const salary = { id: "salary", allocated_budget: 6000 };
const planned = (allocated: number, category_id = "salary") =>
  vi
    .mocked(fetchCategoryMonthRows)
    .mockResolvedValue([{ category_id, allocated }] as Awaited<
      ReturnType<typeof fetchCategoryMonthRows>
    >);

beforeEach(() => vi.clearAllMocks());

describe("income plan of the first month", () => {
  it("starts next month, across the turn of the year", async () => {
    await startIncomeNextMonth("salary", 6000, today);
    expect(vi.mocked(setCategoryBudget).mock.calls).toEqual([
      ["salary", "2027-01-01", 6000, "month"],
      ["salary", "2026-12-01", 0, "month"],
    ]);
  });

  it("starts this month when the salary is still to come", async () => {
    planned(0);
    await startIncomeThisMonth(salary, today);
    expect(vi.mocked(setCategoryBudget).mock.calls).toEqual([
      ["salary", "2026-12-01", 6000, "month"],
    ]);
  });

  it("leaves an existing plan alone", async () => {
    planned(5000);
    await startIncomeThisMonth(salary, today);
    expect(setCategoryBudget).not.toHaveBeenCalled();
  });

  it("does nothing without a row for the income", async () => {
    planned(0, "other");
    await startIncomeThisMonth(salary, today);
    expect(setCategoryBudget).not.toHaveBeenCalled();
  });
});
