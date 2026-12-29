import { describe, it, expect } from "vitest";
import {
  parseSearchParams,
  groupEntries,
  matchesAmountFilters,
  matchesQuery,
  pickAnchor,
  type TxRow,
} from "./publicTransactionSearch";

const row = (o: Partial<TxRow>): TxRow => ({
  id: "a",
  occurred_on: "2026-11-12",
  amount: 10,
  type: "expense",
  source_account_id: null,
  destination_account_id: null,
  category_id: null,
  description: null,
  note: null,
  split_group_id: null,
  created_at: "2026-11-12T10:00:00Z",
  ...o,
});
const qs = (s: string) => new URLSearchParams(s);

describe("parseSearchParams", () => {
  it("requires from and to", () => {
    expect(parseSearchParams(qs("from=2026-01-01")).ok).toBe(false);
    expect(parseSearchParams(qs("")).ok).toBe(false);
  });
  it("rejects ranges over 400 days, accepts exactly 400", () => {
    expect(parseSearchParams(qs("from=2026-01-01&to=2027-02-04")).ok).toBe(true); // 400 days
    expect(parseSearchParams(qs("from=2026-01-01&to=2027-02-05")).ok).toBe(false);
  });
  it("rejects invalid dates and reversed ranges", () => {
    expect(parseSearchParams(qs("from=2026-02-30&to=2026-03-01")).ok).toBe(false);
    expect(parseSearchParams(qs("from=2026-03-02&to=2026-03-01")).ok).toBe(false);
  });
  it("parses amounts to cents and validates them", () => {
    const r = parseSearchParams(qs("from=2026-01-01&to=2026-01-31&amount=79.9"));
    expect(r.ok && r.params.amount).toBe(7990);
    expect(parseSearchParams(qs("from=2026-01-01&to=2026-01-31&amount=-1")).ok).toBe(false);
    expect(
      parseSearchParams(qs("from=2026-01-01&to=2026-01-31&amount_min=5&amount_max=1")).ok,
    ).toBe(false);
  });
  it("defaults and caps limit", () => {
    const base = "from=2026-01-01&to=2026-01-31";
    const d = parseSearchParams(qs(base));
    expect(d.ok && d.params.limit).toBe(50);
    const c = parseSearchParams(qs(base + "&limit=9999"));
    expect(c.ok && c.params.limit).toBe(200);
    expect(parseSearchParams(qs(base + "&limit=0")).ok).toBe(false);
  });
  it("parses comma-separated account ids", () => {
    const id = "11111111-1111-4111-8111-111111111111";
    const r = parseSearchParams(qs(`from=2026-01-01&to=2026-01-31&account_id=${id},${id}`));
    expect(r.ok && r.params.accountIds).toEqual([id, id]);
    expect(parseSearchParams(qs("from=2026-01-01&to=2026-01-31&account_id=x")).ok).toBe(false);
  });
});

describe("groupEntries", () => {
  it("sums split legs into one entry and keeps plain rows", () => {
    const rows = [
      row({ id: "s1", amount: 30.1, split_group_id: "g", created_at: "2026-11-12T10:00:01Z" }),
      row({ id: "s2", amount: 49.8, split_group_id: "g", created_at: "2026-11-12T10:00:00Z" }),
      row({ id: "p", amount: 5 }),
    ];
    const e = groupEntries(rows);
    expect(e).toHaveLength(2);
    const g = e.find((x) => x.anchor.split_group_id === "g")!;
    expect(g.cents).toBe(7990);
    expect(g.anchor.id).toBe("s2");
  });
  it("lists every leg of a split in a stable order, none for a plain row", () => {
    const rows = [
      row({ id: "s1", amount: 9.5, split_group_id: "g" }),
      row({ id: "s2", amount: 30, split_group_id: "g" }),
      row({ id: "s3", amount: 40, split_group_id: "g", created_at: "2026-11-13T10:00:00Z" }),
      row({ id: "p", amount: 5 }),
    ];
    const ids = (input: TxRow[], group: string | null) =>
      groupEntries(input)
        .find((x) => x.anchor.split_group_id === group)!
        .legs.map((l) => l.id);
    expect(ids(rows, "g")).toEqual(["s2", "s1", "s3"]);
    expect(ids([...rows].reverse(), "g")).toEqual(["s2", "s1", "s3"]);
    expect(ids(rows, null)).toEqual([]);
  });
  it("anchor ties break by id", () => {
    expect(pickAnchor([row({ id: "b" }), row({ id: "a" })]).id).toBe("a");
  });
});

describe("matchesAmountFilters", () => {
  const none = { amount: null, amountMin: null, amountMax: null };
  it("exact amount applies to the group sum, to the cent", () => {
    expect(matchesAmountFilters(7990, { ...none, amount: 7990 })).toBe(true);
    expect(matchesAmountFilters(7991, { ...none, amount: 7990 })).toBe(false);
  });
  it("min/max are inclusive", () => {
    const p = { ...none, amountMin: 1000, amountMax: 2000 };
    expect(matchesAmountFilters(1000, p)).toBe(true);
    expect(matchesAmountFilters(2000, p)).toBe(true);
    expect(matchesAmountFilters(999, p)).toBe(false);
    expect(matchesAmountFilters(2001, p)).toBe(false);
  });
});

describe("matchesQuery", () => {
  it("is case-insensitive over description and note", () => {
    expect(matchesQuery({ description: "SWISSCOM AG", note: null }, "swisscom")).toBe(true);
    expect(matchesQuery({ description: null, note: "Rechnung" }, "RECHN")).toBe(true);
    expect(matchesQuery({ description: "x", note: null }, "y")).toBe(false);
    expect(matchesQuery({ description: null, note: null }, null)).toBe(true);
  });
});
