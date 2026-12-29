import { describe, expect, it } from "vitest";
import type { Transaction } from "@/lib/finance";
import {
  buildCardUnits,
  groupUnitsByDate,
  rangeIds,
  sumTransactions,
} from "@/lib/transactionsView";

const tx = (id: string, occurred_on: string, split_group_id: string | null = null) =>
  ({ id, occurred_on, split_group_id }) as unknown as Transaction;

describe("buildCardUnits", () => {
  it("keeps singles in order and folds a split group into one unit at its first leg", () => {
    const units = buildCardUnits([
      tx("a", "2026-09-25"),
      tx("s1", "2026-09-24", "g"),
      tx("b", "2026-09-24"),
      tx("s2", "2026-09-24", "g"),
      tx("c", "2026-09-23"),
    ]);
    expect(units.map((u) => u.key)).toEqual(["a", "g-g", "b", "c"]);
    const g = units[1];
    expect(g.kind === "group" && g.txs.map((t) => t.id)).toEqual(["s1", "s2"]);
  });

  it("never splits a group across a window boundary", () => {
    // The second leg sorts far behind the first; the window of 1 unit still has both.
    const sorted = [
      tx("s1", "2026-09-24", "g"),
      ...Array.from({ length: 50 }, (_, i) => tx(`x${i}`, "2026-09-20")),
      tx("s2", "2026-09-24", "g"),
    ];
    const [first] = buildCardUnits(sorted).slice(0, 1);
    expect(first.kind === "group" && first.txs.length).toBe(2);
  });
});

describe("groupUnitsByDate", () => {
  const units = buildCardUnits([
    tx("a", "2026-09-25"),
    tx("b", "2026-09-25"),
    tx("c", "2026-09-24"),
  ]);

  it("one section per consecutive day", () => {
    expect(groupUnitsByDate(units, true).map(([d, us]) => [d, us.length])).toEqual([
      ["2026-09-25", 2],
      ["2026-09-24", 1],
    ]);
  });

  it("a single flat section for other sorts, none for no rows", () => {
    expect(groupUnitsByDate(units, false).map(([d, us]) => [d, us.length])).toEqual([
      ["__flat__", 3],
    ]);
    expect(groupUnitsByDate([], false)).toEqual([]);
  });
});

describe("sumTransactions", () => {
  const currencyOf = (id: string) => (id === "eur" ? "EUR" : id === "chf" ? "CHF" : undefined);
  const row = (
    type: "expense" | "income" | "transfer",
    amount: number,
    source_account_id = "chf",
    base_amount: number | null = null,
  ) => ({ type, amount, source_account_id, base_amount });

  it("counts a converted foreign booking at its stored value", () => {
    expect(
      sumTransactions(
        [
          row("expense", 50, "eur", 46.84),
          row("expense", 85),
          row("expense", 64),
          row("expense", 250),
          row("expense", 320),
        ],
        currencyOf,
        "CHF",
      ),
    ).toEqual([{ code: "CHF", income: 0, expense: 765.84, net: -765.84, count: 5 }]);
  });

  it("nets income against expenses and leaves transfers out", () => {
    expect(
      sumTransactions(
        [row("income", 0.3), row("expense", 0.1), row("expense", 0.2), row("transfer", 999)],
        currencyOf,
        "CHF",
      ),
    ).toEqual([{ code: "CHF", income: 0.3, expense: 0.3, net: 0, count: 3 }]);
    expect(sumTransactions([row("transfer", 999)], currencyOf, "CHF")).toEqual([]);
  });

  it("keeps a foreign booking without a value in its own currency, after the main one", () => {
    expect(
      sumTransactions([row("expense", 50, "eur"), row("expense", 10)], currencyOf, "CHF").map(
        (t) => [t.code, t.net],
      ),
    ).toEqual([
      ["CHF", -10],
      ["EUR", -50],
    ]);
  });
});

describe("rangeIds", () => {
  const order = ["a", "b", "c", "d", "e"];

  it("covers both ends, in either direction", () => {
    expect(rangeIds(order, ["b"], ["d"])).toEqual(["b", "c", "d"]);
    expect(rangeIds(order, ["d"], ["b"])).toEqual(["b", "c", "d"]);
  });

  it("includes every leg of a clicked split group", () => {
    expect(rangeIds(order, ["a"], ["c", "d"])).toEqual(["a", "b", "c", "d"]);
  });

  it("includes every leg of a split group it starts from, upwards too", () => {
    expect(rangeIds(order, ["c", "d"], ["a"])).toEqual(["a", "b", "c", "d"]);
  });

  it("is only the clicked rows without a listed last click", () => {
    expect(rangeIds(order, [], ["c"])).toEqual(["c"]);
    expect(rangeIds(order, ["gone"], ["c", "d"])).toEqual(["c", "d"]);
  });
});
