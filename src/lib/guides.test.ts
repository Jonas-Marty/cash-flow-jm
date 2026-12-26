import { describe, expect, it } from "vitest";
import { GUIDES, salaryDraft, showGuides } from "./guides";
import type { Category, CategoryGroup } from "./finance";

describe("showGuides", () => {
  const show = (storedStep: string | null, hidden: boolean | null = null, anyOpen = true) =>
    showGuides({ storedStep, hidden, anyOpen });
  it("appears after the walkthrough and goes away when all is done", () => {
    expect(show("done")).toBe(true);
    expect(show("done", null, false)).toBe(false);
  });
  it("leaves users who knew the app before alone", () => {
    expect(show(null)).toBe(false);
  });
  it("waits while the walkthrough is running, whatever was chosen", () => {
    expect(show("expense")).toBe(false);
    expect(show("expense", false)).toBe(false);
  });
  it("follows the user's own choice", () => {
    expect(show("done", true)).toBe(false);
    expect(show(null, false, false)).toBe(true);
  });
});

describe("salary guide", () => {
  const isDone = GUIDES.find((g) => g.id === "salary")!.isDone;
  it("is done once an income repeats", () => {
    expect(isDone({ rules: [] })).toBe(false);
    expect(isDone({ rules: [{ type: "expense", archived: false }] })).toBe(false);
    expect(isDone({ rules: [{ type: "income", archived: true }] })).toBe(false);
    expect(isDone({ rules: [{ type: "income", archived: false }] })).toBe(true);
  });

  const accounts = [
    { id: "visa", type: "liability", archived: false },
    { id: "giro", type: "asset", archived: false },
  ];
  it("takes name, amount and account from the setup", () => {
    const draft = salaryDraft({
      accounts,
      groups: [{ id: "in", kind: "income" }] as CategoryGroup[],
      categories: [
        { id: "food", name: "Essen", group_id: "out", allocated_budget: 400 },
        { id: "pay", name: "Lohn", group_id: "in", allocated_budget: 6000 },
      ] as Category[],
      fallbackName: "Einkommen",
    });
    expect(draft).toMatchObject({
      name: "Lohn",
      type: "income",
      amount: "6000.00",
      category_id: "pay",
      source_account_id: "giro",
    });
  });
  it("starts without them too", () => {
    const draft = salaryDraft({ accounts: [], groups: [], categories: [], fallbackName: "Lohn" });
    expect(draft).toMatchObject({ name: "Lohn", amount: "", category_id: "" });
  });
});
