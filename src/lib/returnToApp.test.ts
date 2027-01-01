import { describe, expect, it, vi } from "vitest";
import { returnTargetFrom, returnToApp } from "./returnToApp";

describe("returnTargetFrom", () => {
  it("keeps only the origin, and the reference", () => {
    expect(returnTargetFrom("https://cloud.example.com/review/1?a=b", "1")).toEqual({
      origin: "https://cloud.example.com",
      ref: "1",
    });
  });

  it.each([null, "", "cloud.example.com", "javascript:alert(1)", "*"])("refuses %j", (value) => {
    expect(returnTargetFrom(value, "1")).toBeNull();
  });
});

describe("returnToApp", () => {
  const target = { origin: "https://cloud.example.com", ref: "doc-1" };
  const created = { id: "t-1", occurred_on: "2026-10-30" };

  it("tells only the named origin, then closes the tab", () => {
    const postMessage = vi.fn();
    const close = vi.fn();
    expect(returnToApp(target, created, { opener: { closed: false, postMessage }, close })).toBe(
      true,
    );
    expect(postMessage).toHaveBeenCalledWith(
      {
        type: "cashflow:transaction-created",
        ref: "doc-1",
        transaction_id: "t-1",
        occurred_on: "2026-10-30",
      },
      "https://cloud.example.com",
    );
    expect(close).toHaveBeenCalled();
  });

  it("leaves the tab open when no page is waiting", () => {
    const close = vi.fn();
    expect(returnToApp(target, created, { opener: null, close })).toBe(false);
    expect(close).not.toHaveBeenCalled();
  });
});
