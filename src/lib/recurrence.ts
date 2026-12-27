/**
 * TypeScript mirror of the SQL recurrence helpers.
 *
 * All calculations are pure date-math and use the *local* `Date` constructor
 * (year/month/day) — same numeric semantics as Postgres `date` values. Never
 * pass a full UTC ISO timestamp through these helpers; use `parseISODate` to
 * lift `YYYY-MM-DD` strings into a `Date` at local midnight.
 */

export type DayRule = "FixedDay" | "LastDay" | "FirstDay";
export type WeekendAdjust = "None" | "PreviousBusinessDay" | "NextBusinessDay";

export function parseISODate(iso: string): Date {
  const [y, m, d] = iso.split("-").map((n) => Number(n));
  return new Date(y, (m ?? 1) - 1, d ?? 1);
}

export function toISODate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function lastDayOfMonth(year: number, month0: number): number {
  return new Date(year, month0 + 1, 0).getDate();
}

/**
 * Return the nth anchor date (0-based) obtained by stepping
 * `intervalMonths` from `anchor`'s month and applying `rule`.
 * FixedDay 29/30/31 snaps down in short months but reverts to the full day
 * in longer months.
 */
export function seriesStep(
  anchor: Date,
  rule: DayRule,
  dom: number | null,
  intervalMonths: number,
  n: number,
): Date {
  const baseYear = anchor.getFullYear();
  const baseMonth = anchor.getMonth() + n * intervalMonths;
  const y = baseYear + Math.floor(baseMonth / 12);
  const mRaw = baseMonth % 12;
  const m = mRaw < 0 ? mRaw + 12 : mRaw;
  const last = lastDayOfMonth(y, m);
  if (rule === "FirstDay") return new Date(y, m, 1);
  if (rule === "LastDay") return new Date(y, m, last);
  const d = Math.min(Math.max(1, dom ?? 1), last);
  return new Date(y, m, d);
}

export function weekendShift(date: Date, adj: WeekendAdjust): Date {
  if (adj === "None") return date;
  const dow = date.getDay(); // 0=Sun..6=Sat
  const r = new Date(date);
  if (adj === "PreviousBusinessDay") {
    if (dow === 6) r.setDate(date.getDate() - 1);
    else if (dow === 0) r.setDate(date.getDate() - 2);
  } else {
    if (dow === 6) r.setDate(date.getDate() + 2);
    else if (dow === 0) r.setDate(date.getDate() + 1);
  }
  return r;
}

export interface RuleShape {
  starts_on: string; // YYYY-MM-DD
  ends_on: string | null;
  recurrence_interval: number;
  execution_day_rule: DayRule;
  execution_day_of_month: number | null;
  execution_weekend_adjustment: WeekendAdjust;
  period_day_rule: DayRule;
  period_day_of_month: number | null;
  /** Months from starts_on's month to the start of the first occurrence's period. */
  period_offset_months: number;
}

/**
 * 1-based index of the execution occurrence with `dueDate` inside the
 * post-skip execution series. Only n=0 can be skipped (when the day-rule
 * anchor lands before `starts_on`).
 */
export function execIndexForDue(r: RuleShape, dueDate: Date): number {
  const starts = parseISODate(r.starts_on);
  const monthsDiff =
    (dueDate.getFullYear() - starts.getFullYear()) * 12 + (dueDate.getMonth() - starts.getMonth());
  const nStep = Math.floor(monthsDiff / r.recurrence_interval);
  const firstAnchor = seriesStep(
    starts,
    r.execution_day_rule,
    r.execution_day_of_month,
    r.recurrence_interval,
    0,
  );
  const skip = firstAnchor < starts ? 1 : 0;
  return nStep - skip + 1;
}

/**
 * True when a rule with an end date has nothing left to book: every entry it
 * made is booked or skipped, and no further one falls before the end date.
 *
 * Entries exist only for the next 14 months, so "no open entry" is not enough:
 * a due date after the newest entry will still get one. The step limit is the
 * one of process_recurring_rules, which creates the entries.
 */
export function isRuleFinished(
  r: Pick<
    RuleShape,
    | "starts_on"
    | "ends_on"
    | "recurrence_interval"
    | "execution_day_rule"
    | "execution_day_of_month"
  >,
  entries: { hasOpen: boolean; lastDueOn: string | null },
): boolean {
  if (!r.ends_on || entries.hasOpen) return false;
  const start = parseISODate(r.starts_on);
  for (let n = 0; n <= 400; n++) {
    const due = toISODate(
      seriesStep(start, r.execution_day_rule, r.execution_day_of_month, r.recurrence_interval, n),
    );
    if (due > r.ends_on) return true;
    if (due < r.starts_on) continue;
    if (!entries.lastDueOn || due > entries.lastDueOn) return false;
  }
  return true;
}

export interface PeriodBounds {
  from: Date;
  to: Date;
}

/**
 * Reporting period [from, to] for a given execution due-date. Mirrors
 * public.period_bounds_for_due_months: the period of occurrence #idx starts
 * (idx - 1) * interval + period_offset_months months after `starts_on`'s
 * month, so it can sit any number of months before or after the payment
 * (a quarterly bill for July–September paid in November: -4). The period
 * series has no "skip before starts_on" filter.
 */
export function periodBoundsForDue(r: RuleShape, dueDate: Date): PeriodBounds {
  const starts = parseISODate(r.starts_on);
  const idx = execIndexForDue(r, dueDate);
  const offset = r.period_offset_months ?? 0;
  const from = seriesStep(
    starts,
    r.period_day_rule,
    r.period_day_of_month,
    1,
    (idx - 1) * r.recurrence_interval + offset,
  );
  const nextStart = seriesStep(
    starts,
    r.period_day_rule,
    r.period_day_of_month,
    1,
    idx * r.recurrence_interval + offset,
  );
  const to = new Date(nextStart);
  to.setDate(to.getDate() - 1);
  return { from, to };
}

export interface PreviewRow {
  n: number; // 1-based
  due: Date;
  effective: Date;
  periodFrom: Date;
  periodTo: Date;
}

/**
 * Generate the next `count` occurrences starting from index 1. Used for the
 * client-side preview in the rule editor.
 */
export function previewOccurrences(r: RuleShape, count: number, fromDate?: Date): PreviewRow[] {
  const starts = parseISODate(r.starts_on);
  const end = r.ends_on ? parseISODate(r.ends_on) : null;
  const rows: PreviewRow[] = [];
  let n = 0;
  let idx = 0;
  while (idx < count && n < 800) {
    const due = seriesStep(
      starts,
      r.execution_day_rule,
      r.execution_day_of_month,
      r.recurrence_interval,
      n,
    );
    n += 1;
    if (due < starts) continue;
    if (end && due > end) break;
    if (fromDate && due < fromDate) continue;
    const eff = weekendShift(due, r.execution_weekend_adjustment);
    const { from, to } = periodBoundsForDue(r, due);
    idx += 1;
    rows.push({ n: idx, due, effective: eff, periodFrom: from, periodTo: to });
  }
  return rows;
}
