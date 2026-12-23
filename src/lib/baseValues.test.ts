import { describe, expect, it, vi } from "vitest";

vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));

import { baseAmount, changesValue, rateRanges, type BaseProposal } from "./baseValues";

describe("baseAmount", () => {
  it("takes the stored value, and the amount where there is none", () => {
    expect(baseAmount({ amount: 100, base_amount: 94 })).toBe(94);
    expect(baseAmount({ amount: 100, base_amount: 0 })).toBe(0);
    expect(baseAmount({ amount: "12.50", base_amount: null })).toBe(12.5);
    expect(baseAmount({ amount: 7 })).toBe(7);
  });
});

describe("rateRanges", () => {
  it("starts early enough for a weekend or holiday", () => {
    expect(rateRanges([{ currency: "EUR", date: "2026-01-02" }])).toEqual([
      { currency: "EUR", from: "2025-12-24", to: "2026-01-02" },
    ]);
  });

  it("asks once per currency and stretch of time", () => {
    const got = rateRanges([
      { currency: "EUR", date: "2026-03-20" },
      { currency: "USD", date: "2026-03-01" },
      { currency: "EUR", date: "2026-03-10" },
      { currency: "EUR", date: "2024-01-15" },
    ]);
    expect(got).toEqual([
      { currency: "EUR", from: "2024-01-06", to: "2024-01-15" },
      { currency: "EUR", from: "2026-03-01", to: "2026-03-20" },
      { currency: "USD", from: "2026-02-20", to: "2026-03-01" },
    ]);
  });

  it("asks for nothing when nothing is needed", () => {
    expect(rateRanges([])).toEqual([]);
  });
});

describe("changesValue", () => {
  const p = (v: Partial<BaseProposal>) =>
    ({
      current_base: null,
      current_dest_base: null,
      base: null,
      dest_base: null,
      ...v,
    }) as BaseProposal;

  it("sees a first value, another value and a removed one", () => {
    expect(changesValue(p({ base: 94 }))).toBe(true);
    expect(changesValue(p({ current_base: 94, base: 95 }))).toBe(true);
    expect(changesValue(p({ dest_base: 376 }))).toBe(true);
    expect(changesValue(p({ current_base: 94, base: 94 }))).toBe(false);
    expect(changesValue(p({}))).toBe(false);
  });
});
