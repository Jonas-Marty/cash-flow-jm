import { test, expect, type Page } from "@playwright/test";
import { stubSupabase, USER_ID } from "./support/stub";
import { DEFAULT_FIXTURES } from "./support/fixtures";
import { stubServerFns } from "./support/serverFn";

/**
 * Bookings behind matched and unsure statement lines used to be out of reach:
 * only rows that were not on the statement had a way to open them.
 */

const importOf = (id: string, file_name: string) => ({
  id,
  account_id: "acc-1",
  file_name,
  file_source: "none",
  storage_path: null,
  external_url: null,
  file_type: "application/pdf",
  period_from: "2026-08-01",
  period_to: "2026-08-31",
  closing_balance: null,
  currency_code: "CHF",
  status: "matched",
  model: "test",
  match_window_days: 3,
  created_at: "2026-09-01T10:00:00Z",
});
const imp = importOf("imp-1", "TopCard August.pdf");
const other = importOf("imp-2", "TopCard July.pdf");

const line = (n: number, description: string, match_status: string, tx: string | null) => ({
  id: `l-${n}`,
  line_no: n,
  booking_date: "2026-08-04",
  value_date: null,
  description,
  amount: -9.95,
  raw_text: null,
  match_status,
  matched_transaction_id: tx,
  match_score: null,
  decision: null,
  suggested_description: null,
  suggested_category_id: null,
  suggested_tags: [],
});

const booking = { occurred_on: "2026-08-03", amount: -9.95, description: "Coop Pronto" };

const transaction = {
  id: "t-1",
  user_id: USER_ID,
  occurred_on: "2026-08-03",
  created_at: "2026-08-03T10:00:00Z",
  description: "Coop Pronto",
  note: null,
  amount: 9.95,
  type: "expense",
  category_id: "c-food",
  source_account_id: null,
  destination_account_id: null,
  destination_amount: null,
  split_group_id: null,
  recurring_rule_id: null,
  latitude: null,
  longitude: null,
  location_label: null,
  location_source: null,
  location_accuracy_m: null,
};

async function openStatements(page: Page) {
  await stubSupabase(page, {
    ...DEFAULT_FIXTURES,
    tables: { ...DEFAULT_FIXTURES.tables, transactions: [transaction] },
  });
  await stubServerFns(page, {
    listStatementImports: () => ({ imports: [other, imp] }),
    getStatementImport: () => ({
      import: imp,
      lines: [
        line(1, "COOP-2716 GOLDAU", "probable", "t-1"),
        line(2, "MIGROS SCHWYZ", "exact", "t-2"),
        line(3, "SBB TICKET", "resolved", "t-3"),
        line(4, "SALDOVORTRAG", "ignored", null),
      ],
      matched: { "t-1": booking, "t-2": booking, "t-3": booking },
      unmatched_app: [
        {
          key: "t:t-4",
          transaction_id: "t-4",
          split_group_id: null,
          ...booking,
          description: "Kiosk",
        },
      ],
    }),
  });
  await page.goto("/statements", { waitUntil: "networkidle" });
  await page.getByRole("button", { name: /TopCard August/ }).click();
  await expect(page.getByText("COOP-2716 GOLDAU")).toBeVisible();
}

test("unsure, matched, confirmed and off-statement titles open their booking", async ({ page }) => {
  await openStatements(page);
  for (const [title, id] of [
    ["COOP-2716 GOLDAU", "t-1"],
    ["MIGROS SCHWYZ", "t-2"],
    ["SBB TICKET", "t-3"],
    ["Kiosk", "t-4"],
  ]) {
    await expect(page.getByRole("link", { name: title })).toHaveAttribute(
      "href",
      new RegExp(`^/edit/${id}\\?`),
    );
  }
  // An ignored line has no booking behind it.
  await expect(page.getByText("SALDOVORTRAG")).toBeVisible();
  await expect(page.getByRole("link", { name: "SALDOVORTRAG" })).toHaveCount(0);
});

for (const how of ["cancel", "browser back"] as const) {
  test(`${how} returns to the same statement`, async ({ page }) => {
    await openStatements(page);
    await page.getByRole("link", { name: "COOP-2716 GOLDAU" }).click();
    await expect(page.locator("#description")).toHaveValue("Coop Pronto");
    if (how === "cancel") await page.getByRole("button", { name: "Cancel", exact: true }).click();
    else await page.goBack();
    await expect(page).toHaveURL(/\/statements\?import=imp-1$/);
    await expect(page.getByText("COOP-2716 GOLDAU")).toBeVisible();
  });
}
