import { test, expect, type Page } from "@playwright/test";
import { stubSupabase } from "./support/stub";
import { DEFAULT_FIXTURES } from "./support/fixtures";

/**
 * The 50/50 button of a split booking: it fills the lines with equal shares, so
 * nobody has to work out half of the amount before marking one part reimbursable.
 * Next to each amount field: what is still left of the charge, one tap away.
 */

const totalField = (page: Page) => page.getByPlaceholder("0.00").first();

async function openSplit(page: Page, total: string) {
  await stubSupabase(page, DEFAULT_FIXTURES);
  await page.goto("/add", { waitUntil: "networkidle" });
  await totalField(page).fill(total);
  await page.locator("#split-toggle").click();
}

/** The amount fields of the split lines; the form's own amount is not in the list. */
const lineAmounts = (page: Page) => page.locator('li input[inputmode="decimal"]');

test("50/50 fills both lines and follows the total", async ({ page }) => {
  await openSplit(page, "86.45");
  const half = page.getByRole("button", { name: "50/50" });
  await half.click();
  await expect(half).toHaveAttribute("aria-pressed", "true");
  await expect(lineAmounts(page).nth(0)).toHaveValue("43.23");
  await expect(lineAmounts(page).nth(1)).toHaveValue("43.22");

  await totalField(page).fill("100");
  await expect(lineAmounts(page).nth(0)).toHaveValue("50.00");
  await expect(lineAmounts(page).nth(1)).toHaveValue("50.00");
});

test("a third line makes it thirds; typing an amount ends the equal shares", async ({ page }) => {
  await openSplit(page, "100");
  await page.getByRole("button", { name: "50/50" }).click();
  await page.getByRole("button", { name: "Add item" }).click();
  await expect(lineAmounts(page)).toHaveCount(3);
  await expect(lineAmounts(page).nth(0)).toHaveValue("33.34");
  await expect(lineAmounts(page).nth(2)).toHaveValue("33.33");

  await lineAmounts(page).nth(0).fill("60");
  await expect(page.getByRole("button", { name: "Divide by 3" })).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  await totalField(page).fill("120");
  await expect(lineAmounts(page).nth(0)).toHaveValue("60.00");
  await expect(lineAmounts(page).nth(1)).toHaveValue("33.33");
});

test("50/50 waits for an amount", async ({ page }) => {
  await openSplit(page, "");
  await expect(page.getByRole("button", { name: "50/50" })).toBeDisabled();
});

test("each amount field shows the rest and takes it with one tap", async ({ page }) => {
  await openSplit(page, "86.45");
  await lineAmounts(page).nth(0).fill("60");
  await expect(page.getByText("+ Rest 26.45")).toHaveCount(2);

  await page.getByRole("button", { name: "Add the rest, 26.45, to item 2" }).click();
  await expect(lineAmounts(page).nth(0)).toHaveValue("60.00");
  await expect(lineAmounts(page).nth(1)).toHaveValue("26.45");
  await expect(page.getByText("Adds up")).toHaveCount(2);

  await lineAmounts(page).nth(0).fill("70");
  await expect(page.getByText("10.00 too much")).toHaveCount(2);
});
