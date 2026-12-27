import { test, expect } from "@playwright/test";
import { stubSupabase, USER_ID } from "./support/stub";
import { DEFAULT_FIXTURES, month } from "./support/fixtures";

/** Auswertungen > Verlauf: every series draws its curves, as lines and as areas. */

const tx = (id: string, type: "income" | "expense", back: number, amount: number) => ({
  id,
  user_id: USER_ID,
  description: id,
  note: null,
  type,
  amount,
  base_amount: null,
  occurred_on: month(back),
  created_at: `${month(back)}T10:00:00Z`,
  source_account_id: type === "expense" ? "a" : null,
  destination_account_id: type === "income" ? "a" : null,
  category_id: null,
  split_group_id: null,
  is_reimbursable: false,
});

test("the trend chart draws income and expenses", async ({ page }) => {
  await stubSupabase(page, {
    ...DEFAULT_FIXTURES,
    tables: {
      ...DEFAULT_FIXTURES.tables,
      transactions: [
        tx("i0", "income", 0, 5000),
        tx("e0", "expense", 0, 3000),
        tx("i1", "income", -1, 4000),
        tx("e1", "expense", -1, 3500),
      ],
    },
  });
  await page.goto("/insights");
  await page.getByRole("tab", { name: /Verlauf|Trends/ }).click();
  await expect(page.locator(".recharts-line-curve")).toHaveCount(2);
  await page.getByRole("button", { name: /^(Fläche|Area)$/ }).click();
  await expect(page.locator(".recharts-area-curve")).toHaveCount(2);
  await page.getByRole("button", { name: /^(Saldo|Net)$/ }).click();
  await expect(page.locator(".recharts-area-curve")).toHaveCount(1);
});
