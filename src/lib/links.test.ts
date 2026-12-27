import { describe, expect, it } from "vitest";
import { linkConvertedTotal, linkTotals } from "@/lib/links";

describe("linkTotals", () => {
  const sym = (id: string) => (id === "eur" ? "€" : "CHF");

  it("sums per currency, expenses negative, transfers left out", () => {
    expect(
      linkTotals(
        [
          { type: "expense", amount: "120.50", source_account_id: "chf" },
          { type: "income", amount: 20, source_account_id: "chf" },
          { type: "transfer", amount: 999, source_account_id: "chf" },
          { type: "expense", amount: 30, source_account_id: "eur" },
        ],
        sym,
      ),
    ).toEqual([
      ["CHF", -100.5],
      ["€", -30],
    ]);
  });

  it("is empty for a link with only transfers", () => {
    expect(linkTotals([{ type: "transfer", amount: 5, source_account_id: "chf" }], sym)).toEqual(
      [],
    );
  });
});

describe("linkConvertedTotal", () => {
  const isForeign = (id: string) => id === "eur";
  const row = (
    type: string,
    amount: number,
    source_account_id = "chf",
    base: number | null = null,
  ) => ({
    type,
    amount,
    source_account_id,
    base_amount: base,
  });

  it("adds foreign bookings at their stored value, transfers left out", () => {
    expect(
      linkConvertedTotal(
        [
          row("expense", 50, "eur", 46.84),
          row("expense", 85),
          row("income", 10),
          row("transfer", 200, "eur"),
        ],
        isForeign,
      ),
    ).toBe(-121.84);
  });

  it("has nothing to convert without a foreign booking", () => {
    expect(linkConvertedTotal([row("expense", 85)], isForeign)).toBeNull();
    expect(linkConvertedTotal([row("transfer", 200, "eur", 188)], isForeign)).toBeNull();
  });

  it("is incomplete while a foreign booking has no value", () => {
    expect(linkConvertedTotal([row("expense", 50, "eur"), row("expense", 85)], isForeign)).toBe(
      "incomplete",
    );
  });
});
