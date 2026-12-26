import { test, expect } from "@playwright/test";
import { stubSupabase, USER_ID } from "./support/stub";
import { DEFAULT_FIXTURES } from "./support/fixtures";

/** A recurring rule is ended when nothing is left to book, not when its end date passes. */

const rule = (id: string, name: string, over: Record<string, unknown>) => ({
  id,
  user_id: USER_ID,
  name,
  type: "expense",
  amount: 20,
  is_variable_amount: false,
  estimated_amount: null,
  source_account_id: "chf",
  destination_account_id: null,
  category_id: "c-food",
  description: null,
  note: null,
  recurrence_interval: 1,
  execution_day_rule: "FixedDay",
  execution_day_of_month: 1,
  execution_weekend_adjustment: "None",
  period_day_rule: "FirstDay",
  period_day_of_month: null,
  period_offset_months: 0,
  starts_on: "2026-01-01",
  ends_on: null,
  auto_post: false,
  archived: false,
  slices: [],
  open_entry: [],
  last_entry: [],
  ...over,
});

test("lists a rule as ended once its last entry is booked", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-12-10T12:00:00"));
  await stubSupabase(page, {
    ...DEFAULT_FIXTURES,
    tables: {
      ...DEFAULT_FIXTURES.tables,
      recurring_rules: [
        rule("r1", "Gym", { ends_on: "2026-12-31", last_entry: [{ due_on: "2026-12-01" }] }),
        rule("r2", "Magazine", {
          ends_on: "2026-11-30",
          open_entry: [{ effective_on: "2026-11-01" }],
          last_entry: [{ due_on: "2026-11-01" }],
        }),
        rule("r3", "Rent", {
          open_entry: [{ effective_on: "2027-01-01" }],
          last_entry: [{ due_on: "2028-01-01" }],
        }),
        // Booked before its date: the date ahead no longer matters.
        rule("r4", "Course", {
          ends_on: "2027-01-15",
          last_entry: [{ due_on: "2027-01-01" }],
        }),
      ],
    },
  });
  await page.goto("/settings", { waitUntil: "networkidle" });

  const section = (title: string) =>
    page.locator("#recurring div", { has: page.getByText(title, { exact: true }) }).last();
  const active = section("Active").locator("xpath=..");
  const ended = section("Ended").locator("xpath=..");
  await expect(active.getByText("Rent")).toBeVisible();
  await expect(active.getByText("Magazine")).toBeVisible();
  await expect(active.getByText("Not booked yet: Nov 1, 2026")).toBeVisible();
  await expect(ended.getByText("Gym")).toBeVisible();
  await expect(ended.getByText("Course")).toBeVisible();
  await expect(ended.getByText("No upcoming due date")).toHaveCount(2);
});
