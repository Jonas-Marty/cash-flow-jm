import { test, expect, type Page } from "@playwright/test";
import { stubSupabase } from "./support/stub";
import { DEFAULT_FIXTURES } from "./support/fixtures";
import { stubServerFns } from "./support/serverFn";

/** The Imports list: the whole file name, and a ring for the lines still open. */

const LONG = "Kontoauszug_CH9300762011623852957_2026-08-01_bis_2026-08-31_Privatkonto.pdf";

const imp = (n: number, file_name: string, line_count: number, open_count: number, more = {}) => ({
  id: `5f0c2b7e-3a41-4c7d-9d0e-2b8a6f1c4e1${n}`,
  account_id: "acc",
  name: null,
  file_name,
  file_source: "internal",
  storage_path: "x",
  external_url: null,
  file_type: "application/pdf",
  period_from: "2026-08-01",
  period_to: "2026-08-31",
  closing_balance: null,
  currency_code: "CHF",
  status: "matched",
  error_message: null,
  updated_at: "2026-09-01T10:00:00Z",
  model: null,
  match_window_days: 3,
  created_at: "2026-09-01T10:00:00Z",
  line_count,
  open_count,
  ...more,
});

async function openList(page: Page) {
  const open = imp(1, LONG, 4, 1);
  const line = { ...LINE };
  await stubSupabase(page, {
    ...DEFAULT_FIXTURES,
    tables: {
      ...DEFAULT_FIXTURES.tables,
      accounts: [{ id: "acc", name: "Privatkonto", type: "checking", archived: false }],
    },
  });
  await stubServerFns(page, {
    getNextcloudStatus: () => ({ configured: false, connected: false }),
    listStatementImports: () => ({
      imports: [
        open,
        imp(2, "Visa_August.pdf", 38, 0),
        imp(3, "doc_20260831_8842.pdf", 20, 20),
        imp(4, "Lohnkonto.pdf", 0, 0, { status: "failed" }),
      ],
    }),
    getStatementImport: () => ({ import: open, lines: [line], matched: {}, unmatched_app: [] }),
    resolveStatementLine: () => {
      line.match_status = "ignored";
      open.open_count = 0;
      return { line };
    },
  });
  await page.goto("/statements", { waitUntil: "networkidle" });
}

const LINE = {
  id: "5f0c2b7e-3a41-4c7d-9d0e-2b8a6f1c4e99",
  line_no: 1,
  booking_date: "2026-08-04",
  value_date: null,
  description: "COOP GOLDAU",
  amount: -9.95,
  raw_text: null,
  match_status: "probable",
  matched_transaction_id: null,
  match_score: null,
  decision: null,
  suggested_description: null,
  suggested_category_id: null,
  suggested_tags: [],
  suggested_repays_id: null,
  suggested_repays_reason: null,
};

for (const [device, width] of [
  ["phone", 390],
  ["desktop", 1280],
] as const) {
  test(`shows the whole file name on a ${device}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await openList(page);
    const name = page.getByText(LONG);
    await expect(name).toBeVisible();
    const cut = await name.evaluate(
      (el) => el.scrollWidth > el.clientWidth || getComputedStyle(el).textOverflow === "ellipsis",
    );
    expect(cut).toBe(false);
    if (process.env.SHOTS)
      await page.screenshot({ path: `${process.env.SHOTS}/${device}.png`, fullPage: true });
  });
}

test("the ring says how many lines are open and follows a decision", async ({ page }) => {
  await openList(page);
  await expect(page.getByRole("button", { name: /Visa_August.*All 38 lines/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /doc_2026.*20 of 20 lines/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /Lohnkonto.*Reading failed/ })).toBeVisible();

  const item = page.getByRole("button", { name: /^Kontoauszug/ });
  await expect(item).toHaveAccessibleName(/1 of 4 lines still open/);
  await item.click();
  await page
    .getByRole("listitem")
    .filter({ hasText: "COOP GOLDAU" })
    .getByRole("button")
    .last()
    .click();
  await expect(item).toHaveAccessibleName(/All 4 lines worked through/);
});
