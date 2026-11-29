import { describe, expect, it } from "vitest";
import { buildHistoryDays, type AccountHistoryData } from "./accountHistory";

const tx = (occurred_on: string, amount: number, id = `${occurred_on}:${amount}`) => ({
  id,
  occurred_on,
  type: (amount < 0 ? "expense" : "income") as "expense" | "income",
  description: null,
  amount,
  category: null,
  other_account: null,
});
const stmt = (as_of: string, statement_balance: number) => ({
  id: as_of,
  as_of,
  statement_balance,
  source: "manual",
  status: "open",
});
const unp = (occurred_on: string, amount: number) => ({
  kind: "pending" as const,
  id: `u${occurred_on}`,
  occurred_on,
  description: null,
  amount,
});

const base: AccountHistoryData = {
  opening_balance: 0,
  start_balance: 1000,
  has_older: false,
  transactions: [],
  unposted: [],
  statements: [],
};

describe("buildHistoryDays", () => {
  it("lists days newest first with end-of-day balances", () => {
    const days = buildHistoryDays(
      {
        ...base,
        transactions: [tx("2026-11-01", -10), tx("2026-11-01", -5.5), tx("2026-11-03", 100)],
      },
      "2026-10-01",
    );
    expect(days.map((d) => [d.date, d.net, d.balance])).toEqual([
      ["2026-11-03", 100, 1084.5],
      ["2026-11-01", -15.5, 984.5],
    ]);
  });

  it("keeps a statement-only day and compares the bank balance", () => {
    const days = buildHistoryDays(
      {
        ...base,
        transactions: [tx("2026-11-01", -10)],
        statements: [stmt("2026-11-02", 985)],
      },
      "2026-10-01",
    );
    expect(days[0]).toMatchObject({ date: "2026-11-02", net: 0, balance: 990, diff: -5 });
    expect(days[0].divergesHere).toBe(true);
  });

  it("marks only where the bank starts to differ", () => {
    const days = buildHistoryDays(
      {
        ...base,
        transactions: [tx("2026-11-05", -5)],
        statements: [
          stmt("2026-11-01", 1000), // matches
          stmt("2026-11-04", 990), // differs: first divergence
          stmt("2026-11-06", 985), // still differs, same gap
          stmt("2026-11-08", 995), // matches again
          stmt("2026-11-09", 994), // differs again: new divergence
        ],
      },
      "2026-10-01",
    );
    const flagged = days.filter((d) => d.divergesHere).map((d) => d.date);
    expect(flagged).toEqual(["2026-11-09", "2026-11-04"]);
  });

  it("puts unposted items on their day and sums every item up to it", () => {
    const days = buildHistoryDays(
      {
        ...base,
        transactions: [tx("2026-11-03", -10)],
        // the first one lies before the loaded range: counted, but gets no row
        unposted: [unp("2026-09-15", -20), unp("2026-11-02", -7)],
      },
      "2026-10-01",
    );
    expect(days.map((d) => d.date)).toEqual(["2026-11-03", "2026-11-02"]);
    const nov2 = days[1];
    expect(nov2.unposted).toHaveLength(1);
    expect(nov2.balance).toBe(1000);
    expect(nov2.unpostedTotal).toBe(-27);
    expect(days[0].unposted).toHaveLength(0);
    expect(days[0].unpostedTotal).toBe(-27);
  });
});
