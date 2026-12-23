import { describe, expect, it } from "vitest";
import { compensationEffect } from "./finance";

const stmt = { account_id: "cash", as_of: "2026-12-20" };
const tx = {
  occurred_on: "2026-12-20",
  amount: 60,
  type: "expense" as const,
  source_account_id: "cash",
  destination_account_id: null,
  destination_amount: null,
};

describe("compensationEffect", () => {
  it("takes an expense off the balance and adds an income", () => {
    expect(compensationEffect(tx, stmt)).toBe(-60);
    expect(compensationEffect({ ...tx, type: "income" }, stmt)).toBe(60);
  });

  it("is nothing for an entry moved past the statement or to another account", () => {
    expect(compensationEffect({ ...tx, occurred_on: "2026-12-21" }, stmt)).toBe(0);
    expect(compensationEffect({ ...tx, source_account_id: "bank" }, stmt)).toBe(0);
  });

  it("counts what a transfer brought in", () => {
    const transfer = { ...tx, type: "transfer" as const, destination_account_id: "cash" };
    expect(
      compensationEffect({ ...transfer, source_account_id: "bank", destination_amount: 55 }, stmt),
    ).toBe(55);
  });
});
