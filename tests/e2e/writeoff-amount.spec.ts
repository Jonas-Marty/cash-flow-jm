import { test, expect, type Page } from "@playwright/test";
import { stubSupabase, USER_ID } from "./support/stub";
import { CATEGORIES, DEFAULT_FIXTURES, month } from "./support/fixtures";

/** The write-off dialog names the amount that is still open, not the whole one. */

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
const tx = (id: string, description: string, amount: number, extra: object = {}) => ({
  id,
  user_id: USER_ID,
  description,
  note: null,
  type: "expense",
  amount,
  occurred_on: month(0),
  created_at: `${month(0)}T10:00:00Z`,
  source_account_id: "chf",
  destination_account_id: null,
  category_id: "c-food",
  split_group_id: null,
  base_amount: null,
  is_reimbursable: true,
  reimbursable_status: "open",
  reimbursable_counterparty: "Anna",
  ...extra,
});
const link = (original: string, settling: string, amount: number) => ({
  id: `${original}-${settling}`,
  user_id: USER_ID,
  original_transaction_id: original,
  settling_transaction_id: settling,
  amount,
});
const repayment = (id: string, description: string, amount: number, category_id: string | null) =>
  tx(id, description, amount, { type: "income", is_reimbursable: false, category_id });

const OPEN = [
  tx("ticket", "Concert ticket", 80),
  tx("pizza", "Pizza evening", 24.5),
  tx("cabin", "Advance for the cabin", 120, { type: "income" }),
  tx("hotel", "Hotel", 200),
  tx("bus", "Bus", 30),
  tx("italy", "Dinner in Rome", 60, { category_id: "s-italy" }),
];
const SETTLED = [tx("lent", "Lent in the shop", 19.5, { reimbursable_status: "settled" })];
const REPAYMENTS = [
  repayment("r1", "Anna, TWINT", 35, "c-food"),
  repayment("r2", "Anna, cash", 15, "c-food"),
  repayment("r3", "Back to Carla", 70, "c-food"),
  repayment("r4", "Hotel and bus", 110, null),
  repayment("r5", "A bit more", 20, null),
];
const LINKS = [
  link("ticket", "r1", 35),
  link("ticket", "r2", 15),
  link("cabin", "r3", 70),
  link("hotel", "r4", 100),
  link("bus", "r4", 10),
  link("lent", "r5", 19.5),
];

const scope = (id: string, name: string, closed_at: string | null) => ({
  ...CATEGORIES[2],
  id,
  name,
  group_id: null,
  is_scope: true,
  closed_at,
});

async function openDialog(page: Page, entry: string, button = "Write off") {
  const categories = [
    ...CATEGORIES,
    scope("s-italy", "Italy", "2026-10-01T10:00:00Z"),
    scope("s-ski", "Ski week", null),
  ];
  const calls = await stubSupabase(page, {
    rpc: DEFAULT_FIXTURES.rpc,
    tables: {
      ...DEFAULT_FIXTURES.tables,
      accounts: [account],
      account_balances: [account],
      categories,
      transactions: OPEN,
      transaction_reimbursements: LINKS,
    },
  });
  // The stub answers without filters; these lists differ only by filter.
  await page.route(/\/rest\/v1\/transactions\?/, async (route) => {
    const q = new URL(route.request().url()).searchParams;
    const ids = q.get("id");
    const json = ids?.startsWith("in.")
      ? REPAYMENTS.filter((r) => ids.includes(r.id))
      : q.get("reimbursable_status") === "eq.settled"
        ? SETTLED
        : null;
    if (!json || route.request().method() !== "GET") return route.fallback();
    await route.fulfill({ json, headers: { "access-control-allow-origin": "*" } });
  });
  await page.goto("/");
  await page
    .locator("li")
    .filter({ hasText: entry })
    .getByRole("button", { name: button })
    .first()
    .click();
  return { dialog: page.getByRole("dialog"), categories, calls };
}

test("partly repaid: shows the sum, the rest and the single repayments", async ({ page }) => {
  const { dialog } = await openDialog(page, "Concert ticket");
  await expect(dialog).toContainText("CHF 80.00");
  await expect(dialog).toContainText("− CHF 50.00");
  await expect(dialog.getByRole("button", { name: "Write off CHF 30.00" })).toBeEnabled();
  await expect(dialog).not.toContainText("also settle other items");

  await expect(dialog).not.toContainText("Anna, TWINT");
  await dialog.getByRole("button", { name: /Already repaid/ }).click();
  await expect(dialog).toContainText("Anna, TWINT");
  await expect(dialog).toContainText("Anna, cash");
});

test("nothing repaid: shows only the whole amount", async ({ page }) => {
  const { dialog } = await openDialog(page, "Pizza evening");
  await expect(dialog.getByRole("button", { name: "Write off CHF 24.50" })).toBeVisible();
  await expect(dialog).not.toContainText("Already repaid");
});

test("money I owe: shows what I have not paid back", async ({ page }) => {
  const { dialog } = await openDialog(page, "Advance for the cabin");
  await expect(dialog).toContainText("− CHF 70.00");
  await expect(dialog.getByRole("button", { name: "Write off CHF 50.00" })).toBeVisible();
});

test("a repayment that also covers another entry is announced", async ({ page }) => {
  const { dialog } = await openDialog(page, "Hotel");
  await expect(dialog.getByRole("button", { name: "Write off CHF 100.00" })).toBeVisible();
  await expect(dialog).toContainText("1 repayment(s) also settle other items");
});

test("repaid too much: shows the surplus", async ({ page }) => {
  const { dialog } = await openDialog(page, "Lent in the shop", "Assign");
  await expect(dialog).toContainText("Repaid too much");
  await expect(dialog).toContainText("CHF 0.50");
  await expect(dialog).not.toContainText("Original amount");
});

test("closed scopes are not offered, open ones are", async ({ page }) => {
  const { dialog } = await openDialog(page, "Pizza evening");
  await expect(dialog).not.toContainText("is closed");
  await dialog.getByRole("combobox").click();
  await expect(page.getByRole("option", { name: "Ski week" })).toBeVisible();
  await expect(page.getByRole("option", { name: "Italy" })).toHaveCount(0);
});

test("an entry of a closed scope: says so and asks for another envelope", async ({ page }) => {
  const { dialog, categories, calls } = await openDialog(page, "Dinner in Rome");
  await expect(dialog).toContainText("Scope “Italy” is closed");
  const submit = dialog.getByRole("button", { name: "Write off CHF 60.00" });
  await expect(submit).toBeDisabled();
  await dialog.getByRole("combobox").click();
  await page.getByRole("option", { name: "Lebensmittel" }).click();
  // The database reopens the scope that the entry leaves.
  categories.find((c) => c.id === "s-italy")!.closed_at = null;
  // The write-off reads the entry first; the stub would return the first row.
  await page.route(/transactions\?.*id=eq\.italy/, (route) =>
    route.request().method() === "GET"
      ? route.fulfill({
          json: OPEN.find((t) => t.id === "italy"),
          headers: { "access-control-allow-origin": "*" },
        })
      : route.fallback(),
  );
  await submit.click();
  await expect(page.getByText("Italy was reopened")).toBeVisible();
  const write = calls.writes.find((w) => w.table === "transactions");
  expect(write?.body).toMatchObject({
    category_id: "c-food",
    reimbursable_status: "written_off",
  });
});
