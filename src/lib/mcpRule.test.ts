import { describe, expect, it } from "vitest";

import { ruleSchedule, unknownPlaceholders } from "./mcpRule";

const TODAY = "2027-01-02";
const ok = (t: Parameters<typeof ruleSchedule>[0]) => {
  const r = ruleSchedule(t, TODAY);
  if (typeof r === "string") throw new Error(r);
  return r;
};

describe("ruleSchedule", () => {
  it("gives the first payment days, moved off the weekend", () => {
    // 31 January 2027 is a Sunday, 28 February too.
    const r = ok({ day_of_month: "last", starts_on: TODAY, on_weekend: "before" });
    expect(r.next).toEqual(["2027-01-29", "2027-02-26", "2027-03-31"]);
    expect(r.columns).toMatchObject({
      execution_day_rule: "LastDay",
      execution_day_of_month: null,
    });
  });

  it("skips to the next turn when the day is before the start", () => {
    expect(ok({ day_of_month: 1, every_months: 3, starts_on: TODAY }).next[0]).toBe("2027-04-01");
  });

  it("refuses a start in the past, which would book old payments", () => {
    expect(ruleSchedule({ day_of_month: 1, starts_on: "2027-01-01" }, TODAY)).toMatch(/today/);
  });

  it.each([
    [{ day_of_month: 32, starts_on: TODAY }, /day_of_month/],
    [{ day_of_month: 1, every_months: 13, starts_on: TODAY }, /every_months/],
    [{ day_of_month: 1, starts_on: "2027-02-30" }, /starts_on/],
    [{ day_of_month: 15, starts_on: TODAY, ends_on: "2027-01-10" }, /No payment/],
  ])("refuses %o", (t, why) => {
    expect(ruleSchedule(t, TODAY)).toMatch(why);
  });
});

it("names placeholders the app cannot fill in", () => {
  expect(unknownPlaceholders("Lohn ${date:MMMM yyyy}", undefined)).toEqual([]);
  expect(unknownPlaceholders("Lohn ${month}")).toEqual(["${month}"]);
});
