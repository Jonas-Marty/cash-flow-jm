import { describe, expect, it } from "vitest";
import { evenShares } from "./evenShares";

describe("evenShares", () => {
  it("halves an even amount", () => {
    expect(evenShares(86.4, 2)).toEqual([43.2, 43.2]);
  });

  it("gives the odd cent to the first line", () => {
    expect(evenShares(86.45, 2)).toEqual([43.23, 43.22]);
  });

  it("adds up to the amount for more lines", () => {
    expect(evenShares(100, 3)).toEqual([33.34, 33.33, 33.33]);
    expect(evenShares(0.05, 3)).toEqual([0.02, 0.02, 0.01]);
  });

  it("has nothing to share without lines", () => {
    expect(evenShares(10, 0)).toEqual([]);
  });
});
