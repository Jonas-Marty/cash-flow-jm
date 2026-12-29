import { test, expect, type Page } from "@playwright/test";
import { stubSupabase, USER_ID } from "./support/stub";
import { DEFAULT_FIXTURES, month } from "./support/fixtures";

/** The sums on the transactions page: of the filtered list, and of the ticked rows. */

const account = (id: string, name: string, currency_code: string, currency_symbol: string) => ({
  id,
  user_id: USER_ID,
  name,
  type: "checking",
  archived: false,
  currency_code,
  currency_symbol,
  opening_balance: 0,
});

const tx = (id: string, description: string, over: Record<string, unknown>) => ({
  id,
  user_id: USER_ID,
  description,
  note: null,
  type: "expense",
  occurred_on: month(0),
  created_at: `${month(0)}T10:00:00Z`,
  source_account_id: "chf",
  destination_account_id: null,
  category_id: "c-food",
  split_group_id: null,
  base_amount: null,
  is_reimbursable: false,
  ...over,
});

const openList = (page: Page) =>
  stubSupabase(page, {
    ...DEFAULT_FIXTURES,
    tables: {
      ...DEFAULT_FIXTURES.tables,
      accounts: [
        account("chf", "Privatkonto", "CHF", "CHF"),
        account("eur", "Revolut", "EUR", "€"),
      ],
      transactions: [
        tx("t1", "Schnapps", { amount: 50, base_amount: 46.84, source_account_id: "eur" }),
        tx("t2", "Hotel", { amount: 320 }),
        tx("t3", "Refund", { amount: 20, type: "income" }),
        tx("t4", "To Revolut", {
          amount: 500,
          type: "transfer",
          destination_account_id: "eur",
          category_id: null,
        }),
      ],
    },
  });

const row = (page: Page, name: string) => page.getByRole("row", { name: new RegExp(name) });

test("sums the filtered bookings and the ticked ones", async ({ page }) => {
  await openList(page);
  await page.goto("/transactions", { waitUntil: "networkidle" });
  await expect(page.getByText("4 results")).toBeVisible();
  await expect(page.getByText("Sum -CHF 346.84")).toBeVisible();

  await row(page, "Schnapps").getByRole("checkbox").click();
  await row(page, "Refund").getByRole("checkbox").click();
  await expect(page.getByText("2 selected")).toBeVisible();
  await expect(page.getByText("Sum -CHF 26.84")).toBeVisible();
  await expect(page.getByText("Expenses -CHF 46.84")).toBeVisible();
  await expect(page.getByText("Income +CHF 20.00")).toBeVisible();
  await expect(page.getByText("Average -CHF 13.42")).toBeVisible();

  // The filter's sum follows the search.
  await page.goto("/transactions?q=Refund", { waitUntil: "networkidle" });
  await expect(page.getByText("Sum +CHF 20.00")).toBeVisible();
});

test("Shift ticks every row in between, transfers named but not summed", async ({ page }) => {
  await openList(page);
  await page.goto("/transactions", { waitUntil: "networkidle" });

  await row(page, "Schnapps").getByRole("checkbox").click();
  await row(page, "To Revolut")
    .getByRole("checkbox")
    .click({ modifiers: ["Shift"] });
  const bar = page.getByRole("region", { name: "4 selected" });
  await expect(bar.getByText("Sum -CHF 346.84")).toBeVisible();
  await expect(bar.getByText("1 transfer not counted (CHF 500.00)")).toBeVisible();

  // Shift on a ticked row clears the range again.
  await row(page, "Hotel")
    .getByRole("checkbox")
    .click({ modifiers: ["Shift"] });
  await expect(page.getByText("1 selected")).toBeVisible();
});
