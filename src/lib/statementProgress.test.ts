import { describe, expect, it } from "vitest";
import { isOpenLine, settledArc } from "./statementProgress";

describe("isOpenLine", () => {
  it("counts missing and unconfirmed lines, not matched or ignored ones", () => {
    const open = ["unmatched", "probable", "exact", "resolved", "ignored"].filter((s) =>
      isOpenLine({ match_status: s }),
    );
    expect(open).toEqual(["unmatched", "probable"]);
  });
});

describe("settledArc", () => {
  it("is full only when nothing is open, and empty only when everything is", () => {
    expect(settledArc(0, 40)).toBe(1);
    expect(settledArc(40, 40)).toBe(0);
    expect(settledArc(10, 40)).toBe(0.75);
  });
  it("keeps a single open or settled line of a long statement visible", () => {
    expect(settledArc(1, 200)).toBe(0.9);
    expect(settledArc(199, 200)).toBe(0.1);
  });
  it("is empty for an import without lines", () => {
    expect(settledArc(0, 0)).toBe(0);
  });
});
