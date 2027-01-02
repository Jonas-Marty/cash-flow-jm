import { test, expect, type Page } from "@playwright/test";
import { stubSupabase, USER_ID } from "./support/stub";
import { DEFAULT_FIXTURES } from "./support/fixtures";

/**
 * "Add repayment" on the dashboard fills in the whole open rest. When people pay
 * back their shares one by one, the income is lowered to one share, and what it
 * repays follows, so the amount is typed once.
 */

const DINNER = {
  id: "t-dinner",
  user_id: USER_ID,
  type: "expense",
  amount: 100,
  occurred_on: "2026-12-30",
  source_account_id: "acc",
  category_id: "c-food",
  description: "Dinner",
  is_reimbursable: true,
  reimbursable_status: "open",
  reimbursable_counterparty: "Team",
};

async function openForm(page: Page, transactions: unknown[], query: string) {
  const calls = await stubSupabase(page, {
    ...DEFAULT_FIXTURES,
    tables: {
      ...DEFAULT_FIXTURES.tables,
      accounts: [
        {
          id: "acc",
          user_id: USER_ID,
          name: "Bank",
          currency_code: "CHF",
          currency_symbol: "CHF",
          archived: false,
          sort_order: 0,
        },
      ],
      transactions,
      transaction_reimbursements: [],
    },
    live: ["transactions"],
  });
  await page.goto(`/add?${query}`, { waitUntil: "networkidle" });
  return calls;
}

async function openRepayment(page: Page) {
  const calls = await openForm(
    page,
    [DINNER],
    "reimburse_for=t-dinner&type=income&amount=100.00&category=c-food",
  );
  await expect(repaid(page)).toHaveValue("100.00");
  return calls;
}

/** The form's own amount. */
const total = (page: Page) => page.getByPlaceholder("0.00").first();
const repaid = (page: Page) => page.getByRole("textbox", { name: "Repaid", exact: true });

test("the repaid amount follows the income and is saved with it", async ({ page }) => {
  const calls = await openRepayment(page);

  await total(page).fill("");
  await total(page).pressSequentially("5");
  await expect(repaid(page)).toHaveValue("5.00");

  // More than the expense has open stays with the income.
  await total(page).fill("120");
  await expect(repaid(page)).toHaveValue("100.00");

  await total(page).fill("5");
  await expect(repaid(page)).toHaveValue("5.00");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect
    .poll(() => calls.rpc.find((c) => c.name === "apply_refund_links")?.body)
    .toMatchObject({ p_links: [{ original_id: "t-dinner", amount: 5 }] });
});

test("an amount typed for the expense stays", async ({ page }) => {
  await openRepayment(page);
  await repaid(page).fill("30");
  await total(page).fill("50");
  await expect(repaid(page)).toHaveValue("30.00");
});

test("the repaid amount of a split line follows that line", async ({ page }) => {
  await openRepayment(page);
  await page.locator("#split-toggle").click();
  const lines = page.locator('li input[inputmode="decimal"][placeholder="0.00"]');
  await expect(lines.nth(0)).toHaveValue("100.00");
  await lines.nth(0).fill("5");
  await expect(repaid(page)).toHaveValue("5.00");
});

test("paying back part of what you owe can be saved", async ({ page }) => {
  const owed = (id: string, description: string, amount: number, occurred_on: string) => ({
    ...DINNER,
    id,
    type: "income",
    description,
    amount,
    occurred_on,
  });
  const calls = await openForm(
    page,
    [owed("t-loan", "Loan", 100, "2026-12-01"), owed("t-tickets", "Tickets", 40, "2026-12-02")],
    "reimburse_for=t-loan,t-tickets&type=expense&amount=140.00",
  );
  await expect(page.getByText("Repays: Loan (100.00), Tickets (40.00)")).toBeVisible();

  await total(page).fill("5");
  await expect(page.getByText("Repays: Loan (5.00)", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect
    .poll(() => calls.writes.find((w) => w.table === "transaction_reimbursements")?.body)
    .toMatchObject({ original_transaction_id: "t-loan", amount: 5 });
});

test("a repayment on the day of the expense is no duplicate", async ({ page }) => {
  // The form opens on today.
  await page.clock.setFixedTime(new Date(`${DINNER.occurred_on}T12:00:00`));
  await openForm(
    page,
    [DINNER],
    "reimburse_for=t-dinner&type=income&amount=100.00&category=c-food",
  );
  await expect(repaid(page)).toHaveValue("100.00");
  const warning = page.getByText(/Possible duplicate transaction|Mögliche doppelte Buchung/);
  await expect(warning).toBeHidden();

  // The same amount spent twice that day still warns.
  await page.getByRole("button", { name: "Expense", exact: true }).click();
  await expect(warning).toBeVisible();
});
