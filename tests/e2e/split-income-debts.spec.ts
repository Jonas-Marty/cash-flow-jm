import { test, expect, type Page } from "@playwright/test";
import { stubSupabase, USER_ID } from "./support/stub";
import { DEFAULT_FIXTURES, month } from "./support/fixtures";

/**
 * Someone repays an expense but sends too much: one split income, one line
 * repays the expense, the other goes back. The impact preview has to be asked
 * about both, and shows both debts.
 */

const account = {
  id: "chf",
  user_id: USER_ID,
  name: "Privatkonto",
  type: "asset",
  archived: false,
  currency_code: "CHF",
  currency_symbol: "CHF",
  opening_balance: 4860,
  balance: 4860,
};
const booking = (id: string, over: Record<string, unknown>) => ({
  id,
  user_id: USER_ID,
  note: null,
  occurred_on: month(0),
  created_at: `${month(0)}T10:00:00Z`,
  source_account_id: "chf",
  destination_account_id: null,
  category_id: null,
  split_group_id: null,
  base_amount: null,
  is_reimbursable: true,
  reimbursable_status: "open",
  reimbursable_counterparty: "Anna",
  ...over,
});
const moved = (kind: string, now: number, after: number, over: object = {}) => ({
  kind,
  now,
  without: now,
  after,
  ref_id: null,
  month: null,
  label: null,
  allocated: null,
  income: null,
  closed: null,
  sweep_target: null,
  error: null,
  ...over,
});
const open = (page: Page, transactions: object[], impact: object[]) =>
  stubSupabase(page, {
    rpc: { ...DEFAULT_FIXTURES.rpc, preview_transaction_impact: impact },
    tables: {
      ...DEFAULT_FIXTURES.tables,
      accounts: [account],
      account_balances: [account],
      transactions,
    },
  });
type Call = { p_ops: Array<{ row: Record<string, unknown>; links?: unknown }> };
const lastOps = (calls: Awaited<ReturnType<typeof stubSupabase>>) =>
  (calls.rpc.filter((c) => c.name === "preview_transaction_impact").pop()?.body as Call | undefined)
    ?.p_ops;

test("a split income that repays one debt and makes another shows both", async ({ page }) => {
  const calls = await open(
    page,
    [booking("e1", { type: "expense", description: "Concert ticket", amount: 80 })],
    [
      moved("account", 4860, 4960, { ref_id: "chf" }),
      moved("person", 80, 0, { label: "Anna", income: false }),
      moved("person", 0, 20, { label: "Anna", income: true }),
    ],
  );
  await page.goto("/add", { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Income", exact: true }).click();
  await page.getByPlaceholder("0.00").first().fill("100");
  await page.locator("#split-toggle").click();
  const amounts = page.locator('li input[inputmode="decimal"]');
  await amounts.nth(0).fill("80");
  await amounts.nth(1).fill("20");

  // On an income the switch is about money you owe, and says so.
  await page.getByRole("switch", { name: "I'll pay this money back" }).nth(1).click();
  await page
    .locator("li")
    .filter({ hasText: "To whom (e.g. Employer, Anna)" })
    .getByRole("combobox")
    .last()
    .fill("Anna");
  await page.keyboard.press("Tab");
  await expect(page.getByText("To pay back · Anna")).toBeVisible();

  await page
    .getByRole("button", { name: /Repays expenses/ })
    .first()
    .click();
  await page.getByRole("checkbox").first().check();

  await expect.poll(() => lastOps(calls)?.[0]?.links).toBeTruthy();
  const [repays, back] = lastOps(calls)!;
  expect(repays.row).toMatchObject({ amount: 80, is_reimbursable: false });
  expect(repays.links).toMatchObject([{ original_id: "e1", amount: 80 }]);
  expect(back.row).toMatchObject({
    amount: 20,
    is_reimbursable: true,
    reimbursable_counterparty: "Anna",
  });
  expect(back.links).toBeUndefined();

  const card = page.locator('[data-tour="impact"]');
  await expect(card).toContainText("Owed to you · Anna");
  await expect(card).toContainText("You owe · Anna");
});

test("an expense that pays a debt back tells the preview", async ({ page }) => {
  const calls = await open(
    page,
    [booking("i1", { type: "income", description: "Too much", amount: 20 })],
    [moved("person", 20, 0, { label: "Anna", income: true })],
  );
  await page.goto("/add?type=expense&amount=20&reimburse_for=i1", { waitUntil: "networkidle" });
  await expect.poll(() => lastOps(calls)?.[0]?.links).toEqual([{ original_id: "i1", amount: 20 }]);
});
