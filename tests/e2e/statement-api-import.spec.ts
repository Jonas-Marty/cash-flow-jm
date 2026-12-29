import { test, expect, type Page } from "@playwright/test";
import { stubSupabase } from "./support/stub";
import { DEFAULT_FIXTURES } from "./support/fixtures";
import { stubServerFns } from "./support/serverFn";

/** Statements sent through the API are read in the background; account numbers sort them. */

const ID = "5f0c2b7e-3a41-4c7d-9d0e-2b8a6f1c4e10";
const ACCOUNTS = [
  {
    id: "acc",
    name: "Visa",
    type: "liability",
    archived: false,
    currency_code: "CHF",
    currency_symbol: "CHF",
    opening_balance: 0,
    statement_numbers: ["1234 56XX XXXX 1234"],
  },
  {
    id: "bank",
    name: "Lohnkonto",
    type: "asset",
    archived: false,
    currency_code: "CHF",
    currency_symbol: "CHF",
    opening_balance: 0,
    statement_numbers: [],
  },
];

async function stubBase(page: Page) {
  await stubSupabase(page, {
    ...DEFAULT_FIXTURES,
    tables: { ...DEFAULT_FIXTURES.tables, accounts: ACCOUNTS },
  });
}

test("a failed import says why and is read again", async ({ page }) => {
  const imp = {
    id: ID,
    account_id: "acc",
    name: null,
    file_name: "Visa August.pdf",
    file_source: "nextcloud",
    storage_path: null,
    external_url: "https://cloud.test/f/42",
    file_type: null,
    period_from: null as string | null,
    period_to: null as string | null,
    closing_balance: null,
    currency_code: "CHF",
    status: "failed",
    error_message: "This PDF has no readable text layer." as string | null,
    updated_at: new Date().toISOString(),
    model: null,
    match_window_days: 3,
    created_at: "2026-09-01T10:00:00Z",
  };
  await stubBase(page);
  await stubServerFns(page, {
    getNextcloudStatus: () => ({ configured: false, connected: false }),
    listStatementImports: () => ({ imports: [imp] }),
    getStatementImport: () => ({ import: imp, lines: [], matched: {}, unmatched_app: [] }),
    retryStatementImport: () => {
      Object.assign(imp, { status: "processing", error_message: null });
      return { started: true };
    },
  });
  await page.goto(`/statements?import=${ID}`, { waitUntil: "networkidle" });
  await expect(page.getByText("This PDF has no readable text layer.")).toBeVisible();
  await expect(page.getByText("Nothing open.")).toHaveCount(0);

  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("status")).toContainText("in the background");

  // The page notices by itself that reading is done.
  Object.assign(imp, { status: "matched", period_from: "2026-08-01", period_to: "2026-08-31" });
  await expect(page.getByText("2026-08-01 – 2026-08-31")).toBeVisible();
  await expect(page.getByRole("status")).toHaveCount(0);
});

test("an account's numbers are shortened, checked and saved", async ({ page }) => {
  await stubBase(page);
  const saved: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "PATCH" && r.url().includes("/accounts")) saved.push(r.postData() ?? "");
  });
  await page.goto("/settings", { waitUntil: "networkidle" });
  await page
    .getByRole("listitem")
    .filter({ hasText: "Lohnkonto" })
    .getByRole("button", { name: "Edit account" })
    .click();
  const field = page.getByLabel("Numbers on statements");

  await field.fill("XXXX XXXX XXXX 1234");
  await field.press("Enter");
  await expect(page.getByText("already belongs to the account Visa")).toBeVisible();

  await field.fill("4111 1111 1111 1111");
  await field.press("Enter");
  await expect(page.getByText("4111 11XX XXXX 1111")).toBeVisible();

  // Still in the field when Save is pressed.
  await field.fill("CH9300762011623852957");
  await page.getByRole("button", { name: "Save" }).last().click();
  await expect.poll(() => saved.length).toBe(1);
  expect(JSON.parse(saved[0]).statement_numbers).toEqual([
    "4111 11XX XXXX 1111",
    "CH93 0076 2011 6238 5295 7",
  ]);
});
