import { test, expect, type Page } from "@playwright/test";
import { stubSupabase, USER_ID } from "./support/stub";
import { DEFAULT_FIXTURES } from "./support/fixtures";

/** Pending entries an agent proposed: an expense others pay back, and a repayment of it. */

const row = (over: Record<string, unknown>) => ({
  user_id: USER_ID,
  occurred_on: "2027-01-02",
  status: "pending",
  source_account_id: null,
  category_id: null,
  external_source: "agent",
  note: null,
  suggested_tags: [],
  is_reimbursable: false,
  reimbursable_counterparty: null,
  repays_transaction_id: null,
  repays_pending_id: null,
  created_at: "2027-01-02T10:00:00Z",
  ...over,
});
const expense = row({
  id: "p-exp",
  type: "expense",
  amount: 150,
  description: "Scout camp groceries",
  is_reimbursable: true,
  reimbursable_counterparty: "Scouts",
});
const income = row({
  id: "p-inc",
  type: "income",
  amount: 12,
  description: "Anna",
  repays_transaction_id: "t-exp",
});

async function open(page: Page) {
  const calls = await stubSupabase(page, {
    ...DEFAULT_FIXTURES,
    tables: {
      ...DEFAULT_FIXTURES.tables,
      pending_transactions: [expense, income],
      transactions: [{ id: "t-exp", user_id: USER_ID, description: "Camp bus" }],
    },
  });
  await page.goto("/pending", { waitUntil: "networkidle" });
  return calls;
}

test("says what is paid back, and by whom", async ({ page }) => {
  await open(page);
  await expect(page.getByText("Will be paid back by Scouts")).toBeVisible();
  await expect(page.getByText("Will repay: Camp bus")).toBeVisible();
});

test("the link can be removed before confirming", async ({ page }) => {
  const calls = await open(page);
  const badge = page.locator("li").filter({ hasText: "Will repay: Camp bus" });
  await badge.getByRole("button", { name: "Remove link" }).click();
  await expect
    .poll(() => calls.writes.filter((w) => w.table === "pending_transactions").at(-1)?.body)
    .toMatchObject({ is_reimbursable: false, repays_transaction_id: null });
});
