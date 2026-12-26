import { afterEach, describe, expect, it, vi } from "vitest";

const upsert = vi.hoisted(() => vi.fn(async (_rows: unknown[]) => ({ error: null })));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: () => ({ upsert }) } }));

import {
  baseAmount,
  changesValue,
  loadDayRates,
  rateRanges,
  splitBase,
  type BaseProposal,
} from "./baseValues";

describe("baseAmount", () => {
  it("takes the stored value, and the amount where there is none", () => {
    expect(baseAmount({ amount: 100, base_amount: 94 })).toBe(94);
    expect(baseAmount({ amount: 100, base_amount: 0 })).toBe(0);
    expect(baseAmount({ amount: "12.50", base_amount: null })).toBe(12.5);
    expect(baseAmount({ amount: 7 })).toBe(7);
  });
});

describe("splitBase", () => {
  it("shares a value out by amount, to the cent", () => {
    expect(splitBase(90, [60, 40])).toEqual([54, 36]);
    expect(splitBase(10, [1, 1, 1])).toEqual([3.33, 3.34, 3.33]);
    expect(splitBase(0, [5, 5])).toEqual([0, 0]);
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

describe("loadDayRates", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    upsert.mockClear();
  });
  const answer = (body: unknown, ok = true) => {
    const fetch = vi.fn(async (_url: string) => ({ ok, json: async () => body }));
    vi.stubGlobal("fetch", fetch);
    return fetch;
  };
  const need = [{ currency: "EUR", date: "2026-03-08" }]; // a Sunday

  it("stores every rate of the range, the days before a weekend included", async () => {
    const fetch = answer({
      base: "EUR",
      rates: { "2026-03-05": { CHF: 0.93 }, "2026-03-06": { CHF: 0.94 } },
    });
    expect(await loadDayRates(need, "CHF")).toBe(true);
    expect(fetch.mock.calls[0][0]).toContain("/v1/2026-02-27..2026-03-08?base=EUR&symbols=CHF");
    expect(upsert.mock.calls[0][0]).toEqual([
      { currency_code: "EUR", on_date: "2026-03-05", rate: 0.93 },
      { currency_code: "EUR", on_date: "2026-03-06", rate: 0.94 },
    ]);
  });

  it("ignores rates for another base currency", async () => {
    answer({ base: "USD", rates: { "2026-03-06": { CHF: 0.8 } } });
    expect(await loadDayRates(need, "CHF")).toBe(false);
    expect(upsert).not.toHaveBeenCalled();
  });

  it("stores nothing when the answer has no rates", async () => {
    answer({ base: "EUR", rates: {} });
    expect(await loadDayRates(need, "CHF")).toBe(false);
    answer({ base: "EUR" });
    expect(await loadDayRates(need, "CHF")).toBe(false);
    expect(upsert).not.toHaveBeenCalled();
  });

  it("stores nothing when the service fails", async () => {
    answer({}, false);
    expect(await loadDayRates(need, "CHF")).toBe(false);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Promise.reject(new Error("offline"))),
    );
    expect(await loadDayRates(need, "CHF")).toBe(false);
    expect(upsert).not.toHaveBeenCalled();
  });
});
