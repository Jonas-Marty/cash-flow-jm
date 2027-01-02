import type { DayRule, WeekendAdjust } from "@/lib/recurrence";
import { previewOccurrences, toISODate } from "@/lib/recurrence";
import { sanitizeTemplate } from "@/lib/recurringAi";

/** When a recurring rule runs, as an agent states it over MCP. */
export interface RuleTiming {
  every_months?: unknown;
  day_of_month?: unknown;
  on_weekend?: unknown;
  starts_on?: unknown;
  ends_on?: unknown;
}

const WEEKEND: Record<string, WeekendAdjust> = {
  keep: "None",
  before: "PreviousBusinessDay",
  after: "NextBusinessDay",
};

const isDate = (v: unknown): v is string =>
  typeof v === "string" &&
  /^\d{4}-\d{2}-\d{2}$/.test(v) &&
  !Number.isNaN(Date.parse(v)) &&
  new Date(v).toISOString().slice(0, 10) === v;

/**
 * The rule's schedule columns and its first payment days, or why they make no sense.
 * A rule from an agent never starts in the past: the next run would book every
 * payment since then at once.
 */
export function ruleSchedule(t: RuleTiming, today: string) {
  const interval = t.every_months == null ? 1 : Number(t.every_months);
  if (!Number.isInteger(interval) || interval < 1 || interval > 12) {
    return "every_months must be a whole number from 1 to 12";
  }
  const last = t.day_of_month === "last";
  const day = Number(t.day_of_month);
  if (!last && (!Number.isInteger(day) || day < 1 || day > 31)) {
    return 'day_of_month must be 1 to 31, or "last"';
  }
  if (!isDate(t.starts_on)) return "starts_on is not a date (YYYY-MM-DD)";
  if (t.ends_on != null && !isDate(t.ends_on)) return "ends_on is not a date (YYYY-MM-DD)";
  if (t.starts_on < today) {
    return `starts_on must be today (${today}) or later. Payments before that have to be added as single entries.`;
  }
  const columns = {
    recurrence_interval: interval,
    execution_day_rule: (last ? "LastDay" : "FixedDay") as DayRule,
    execution_day_of_month: last ? null : day,
    execution_weekend_adjustment: WEEKEND[String(t.on_weekend ?? "keep")] ?? "None",
    period_day_rule: "FixedDay" as DayRule,
    period_day_of_month: 1,
    period_offset_months: 0,
    starts_on: t.starts_on,
    ends_on: (t.ends_on as string | undefined) ?? null,
  };
  const next = previewOccurrences(columns, 3).map((o) => toISODate(o.effective));
  if (next.length === 0) return "No payment falls between starts_on and ends_on";
  return { columns, next };
}

/** Placeholders the rule could not fill in, e.g. `${month}`. */
export function unknownPlaceholders(...texts: (string | undefined)[]): string[] {
  return texts.flatMap((s) => (s ? sanitizeTemplate(s).removed : []));
}
