import { describe, expect, it } from "vitest";
import { TOUR_HINTS, hintIndexFor, openingFor, parseMoney, resolveStep } from "./onboarding";

describe("resolveStep", () => {
  it("starts for a user who was never asked and has no account", () => {
    expect(resolveStep(null, 0)).toBe("accounts");
  });
  it("leaves users with accounts alone", () => {
    expect(resolveStep(null, 2)).toBe("done");
  });
  it("waits until the accounts are known", () => {
    expect(resolveStep(null, undefined)).toBeNull();
  });
  it("resumes a stored step, whatever accounts exist", () => {
    expect(resolveStep("budgets", 1)).toBe("budgets");
    expect(resolveStep("done", 0)).toBe("done");
  });
  it("stays away when the column is missing or holds something unknown", () => {
    expect(resolveStep(undefined, 0)).toBe("done");
    expect(resolveStep("later", 0)).toBe("done");
  });
});

describe("hintIndexFor", () => {
  const hints = TOUR_HINTS.expense;
  it("keeps the current hint on its own page", () => {
    expect(hintIndexFor(hints, 3, "/add")).toBe(3);
  });
  it("moves to the first hint of the page that was opened", () => {
    expect(hintIndexFor(hints, 0, "/add")).toBe(1);
    expect(hintIndexFor(hints, 3, "/")).toBe(0);
  });
  it("has nothing to say on other pages", () => {
    expect(hintIndexFor(hints, 2, "/insights")).toBe(-1);
  });
});

describe("parseMoney", () => {
  it.each([
    ["1'234.50", 1234.5],
    ["1’234.50", 1234.5],
    ["1 234,50", 1234.5],
    ["1.234,50", 1234.5],
    ["1,234.50", 1234.5],
    ["12,5", 12.5],
    ["-20", -20],
    ["0", 0],
  ])("reads %s", (raw, n) => expect(parseMoney(raw)).toBe(n));
  it.each(["", "abc", "1.2.3", "-"])("refuses %j", (raw) => expect(parseMoney(raw)).toBeNull());
});

describe("openingFor", () => {
  it("stores a card's debt as a negative balance, however it was typed", () => {
    expect(openingFor("liability", 500)).toBe(-500);
    expect(openingFor("liability", -500)).toBe(-500);
    expect(Object.is(openingFor("liability", 0), 0)).toBe(true);
  });
  it("keeps an overdrawn bank account negative", () => {
    expect(openingFor("asset", -20)).toBe(-20);
  });
});
