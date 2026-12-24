import { test, expect, type Page } from "@playwright/test";
import { stubSupabase } from "./support/stub";
import { DEFAULT_FIXTURES } from "./support/fixtures";
import { stubServerFns } from "./support/serverFn";

/** A statement import's own name: set it on import, change it later, clear it again. */

const ID = "5f0c2b7e-3a41-4c7d-9d0e-2b8a6f1c4e10";
const FILE = "doc_20260831_8842.pdf";

async function openStatements(page: Page) {
  const imp = {
    id: ID,
    account_id: "acc",
    name: null as string | null,
    file_name: FILE,
    file_source: "none",
    storage_path: null,
    external_url: null,
    file_type: "application/pdf",
    period_from: "2026-08-01",
    period_to: "2026-08-31",
    closing_balance: null,
    currency_code: "CHF",
    status: "matched",
    model: null,
    match_window_days: 3,
    created_at: "2026-09-01T10:00:00Z",
  };
  const calls: { extract: string[]; rename: string[] } = { extract: [], rename: [] };
  await stubSupabase(page, {
    ...DEFAULT_FIXTURES,
    tables: {
      ...DEFAULT_FIXTURES.tables,
      accounts: [{ id: "acc", name: "Visa", type: "credit_card", archived: false }],
    },
  });
  await stubServerFns(page, {
    getNextcloudStatus: () => ({ configured: false, connected: false }),
    listStatementImports: () => ({ imports: [imp] }),
    getStatementImport: () => ({ import: imp, lines: [], matched: {}, unmatched_app: [] }),
    extractStatement: (body) => {
      calls.extract.push(body);
      return { import_id: ID };
    },
    renameStatementImport: (body) => {
      calls.rename.push(body);
      imp.name = body.includes("Visa August") ? "Visa August" : null;
      return { name: imp.name };
    },
  });
  await page.goto(`/statements?import=${ID}`, { waitUntil: "networkidle" });
  return calls;
}

test("renames an import, and a blank name brings the file name back", async ({ page }) => {
  const calls = await openStatements(page);
  await expect(page.getByRole("heading", { name: FILE })).toBeVisible();

  await page.getByRole("button", { name: "Edit name" }).click();
  await page.getByPlaceholder(FILE).fill("Visa August");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Visa August" })).toBeVisible();
  // The list follows, and the file stays recognisable under the name.
  await expect(page.getByRole("button", { name: /^Visa August/ })).toBeVisible();
  await expect(page.getByText(FILE)).toBeVisible();

  await page.getByRole("button", { name: "Edit name" }).click();
  await page.getByPlaceholder(FILE).fill("something else");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("heading", { name: "Visa August" })).toBeVisible();
  expect(calls.rename).toHaveLength(1);

  await page.getByRole("button", { name: "Edit name" }).click();
  await page.getByPlaceholder(FILE).fill("");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("heading", { name: FILE })).toBeVisible();
});

test("sends the name typed in the import form", async ({ page }) => {
  const calls = await openStatements(page);
  await page.locator('input[type="file"]').setInputFiles({
    name: "export.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("Datum;Text;Betrag\n2026-08-01;Migros;-12.50\n".repeat(5)),
  });
  // The form shows what the import is called if the field stays empty.
  const name = page.getByLabel(/^Name/);
  await expect(name).toHaveAttribute("placeholder", "export.csv");
  await name.fill("Visa August");
  await page.getByRole("button", { name: "Extract & match" }).click();
  await expect.poll(() => calls.extract.length).toBe(1);
  expect(calls.extract[0]).toContain("Visa August");
  await expect(name).toHaveValue("");
});
