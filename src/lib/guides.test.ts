import { describe, expect, it } from "vitest";
import {
  GUIDES,
  renameDraft,
  salaryDraft,
  showGuides,
  subscriptionDraft,
  withPeriodOfPayment,
} from "./guides";
import { previewOccurrences, toISODate } from "./recurrence";
import { emptyDraft, type Draft } from "./recurringDraft";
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
    expect(isDone({ rules: [], categories: [] })).toBe(false);
    expect(isDone({ rules: [{ type: "expense", archived: false }], categories: [] })).toBe(false);
    expect(isDone({ rules: [{ type: "income", archived: true }], categories: [] })).toBe(false);
    expect(isDone({ rules: [{ type: "income", archived: false }], categories: [] })).toBe(true);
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
      description: "Lohn ${date:MMMM yyyy}",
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

describe("period while a guide is running", () => {
  /** Payment day and period of the first two bookings. */
  const bookings = (d: Draft) =>
    previewOccurrences(
      {
        ...d,
        ends_on: null,
        execution_day_of_month: Number(d.execution_day_of_month),
        period_day_of_month: Number(d.period_day_of_month),
      },
      2,
    ).map((r) => [r.due, r.periodFrom, r.periodTo].map(toISODate));
  const draft = (starts_on: string, day: string, interval = 1): Draft => ({
    ...emptyDraft(),
    starts_on,
    execution_day_of_month: day,
    recurrence_interval: interval,
  });

  it("runs from payment to payment for a subscription", () => {
    // Started after this month's payment day, so the first payment is in January.
    expect(bookings(withPeriodOfPayment("subscription", draft("2026-12-26", "15")))).toEqual([
      ["2027-01-15", "2027-01-15", "2027-02-14"],
      ["2027-02-15", "2027-02-15", "2027-03-14"],
    ]);
    expect(bookings(withPeriodOfPayment("subscription", draft("2026-12-01", "15")))[0]).toEqual([
      "2026-12-15",
      "2026-12-15",
      "2027-01-14",
    ]);
  });
  it("covers a year for a yearly subscription", () => {
    expect(bookings(withPeriodOfPayment("subscription", draft("2026-12-26", "15", 12)))[0]).toEqual(
      ["2027-12-15", "2027-12-15", "2028-12-14"],
    );
  });
  it("is the month of the payment for a salary", () => {
    expect(bookings(withPeriodOfPayment("salary", draft("2026-12-26", "25")))[0]).toEqual([
      "2027-01-25",
      "2027-01-01",
      "2027-01-31",
    ]);
  });
});

describe("subscription guide", () => {
  it("is done once an expense repeats", () => {
    const isDone = GUIDES.find((g) => g.id === "subscription")!.isDone;
    expect(isDone({ rules: [{ type: "income", archived: false }], categories: [] })).toBe(false);
    expect(isDone({ rules: [{ type: "expense", archived: false }], categories: [] })).toBe(true);
  });
  it("carries a new name over into the text", () => {
    const draft = renameDraft(renameDraft(subscriptionDraft([]), ""), "Spotify");
    expect(draft.name).toBe("Spotify");
    expect(draft.description).toBe("Spotify ${periodFrom:dd.MM.} – ${periodTo:dd.MM.yyyy}");
    expect(renameDraft({ ...draft, description: "Musik" }, "Deezer").description).toBe("Musik");
    // Also when the name is cleared first.
    const own = renameDraft({ ...draft, description: "Musik" }, "");
    expect(renameDraft(own, "Deezer").description).toBe("Musik");
  });
});

describe("scope guide", () => {
  it("is done once there is a scope, also a closed one", () => {
    const isDone = GUIDES.find((g) => g.id === "scope")!.isDone;
    expect(isDone({ rules: [], categories: [{ is_scope: false }] })).toBe(false);
    expect(isDone({ rules: [], categories: [{ is_scope: true }] })).toBe(true);
  });
});
