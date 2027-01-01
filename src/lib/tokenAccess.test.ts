import { describe, expect, it } from "vitest";
import { RateLimiter } from "./rateLimit";
import { allowsAccess, isExpired } from "./tokenAccess";

describe("allowsAccess", () => {
  it("includes the lower levels and nothing above", () => {
    expect(allowsAccess("book", "read")).toBe(true);
    expect(allowsAccess("book", "book")).toBe(true);
    expect(allowsAccess("propose", "book")).toBe(false);
    expect(allowsAccess("book", "full")).toBe(false);
  });
  it("allows nothing for an unknown level", () => {
    expect(allowsAccess("admin", "read")).toBe(false);
  });
});

describe("isExpired", () => {
  it("ends at the given moment; null never ends", () => {
    const at = "2027-01-01T00:00:00Z";
    expect(isExpired(at, Date.parse(at))).toBe(true);
    expect(isExpired(at, Date.parse(at) - 1)).toBe(false);
    expect(isExpired(null)).toBe(false);
  });
});

describe("RateLimiter", () => {
  it("counts per key and says how long to wait", () => {
    const l = new RateLimiter(2, 60_000);
    expect([l.hit("a", 0), l.hit("a", 1), l.hit("a", 30_000)]).toEqual([0, 0, 30]);
    expect(l.hit("b", 30_000)).toBe(0);
    expect(l.hit("a", 60_000)).toBe(0);
  });
});
