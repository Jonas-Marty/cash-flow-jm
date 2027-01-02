import { describe, expect, it } from "vitest";

import { ruleChange, ruleSchedule, unknownPlaceholders } from "./mcpRule";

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

describe("ruleChange", () => {
  const rule = {
    starts_on: "2026-10-01",
    ends_on: null,
    recurrence_interval: 1,
    execution_day_rule: "FixedDay" as const,
    execution_day_of_month: 25,
    execution_weekend_adjustment: "None" as const,
    period_day_rule: "FixedDay" as const,
    period_day_of_month: 1,
    period_offset_months: 0,
  };
  const paid = [
    { due_on: "2026-11-25", status: "posted" },
    { due_on: "2026-12-25", status: "posted" },
    { due_on: "2027-01-25", status: "pending" },
  ];
  const change = (t: Parameters<typeof ruleChange>[1], occurrences = paid) => {
    const r = ruleChange(rule, t, occurrences, TODAY);
    if (typeof r === "string") throw new Error(r);
    return r;
  };

  it("plans on after the latest payment that is done", () => {
    expect(change({ day_of_month: 5 })).toMatchObject({
      past: [],
      next: ["2027-01-05", "2027-02-05", "2027-03-05"],
    });
  });

  it("says which payments of the past the new timing would catch up on", () => {
    expect(change({ day_of_month: 28 }).past).toEqual(["2026-12-28"]);
    expect(change({}, []).past).toEqual(["2026-10-25", "2026-11-25", "2026-12-25"]);
  });

  it("keeps what is not named, and null removes the end", () => {
    expect(change({ every_months: 3 }).columns).toMatchObject({
      recurrence_interval: 3,
      execution_day_of_month: 25,
    });
    const ending = ruleChange({ ...rule, ends_on: "2027-06-30" }, { ends_on: null }, paid, TODAY);
    expect(ending).toMatchObject({ columns: { ends_on: null } });
    expect(ruleChange(rule, { ends_on: "2026-01-01" }, paid, TODAY)).toMatch(/before/);
  });
});
