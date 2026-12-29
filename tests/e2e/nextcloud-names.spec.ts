import { test, expect } from "@playwright/test";
import { stubSupabase } from "./support/stub";
import { DEFAULT_FIXTURES } from "./support/fixtures";
import { stubServerFns } from "./support/serverFn";

/** A statement renamed in Nextcloud shows its new file name once the page is opened. */

const ID = "5f0c2b7e-3a41-4c7d-9d0e-2b8a6f1c4e10";
const OLD = "doc_8842.pdf";
const NEW = "Visa August 2026.pdf";

const statement = (name: string | null) => ({
  id: ID,
  account_id: "acc",
  name,
  file_name: OLD,
  file_source: "nextcloud",
  storage_path: null,
  external_url: "https://cloud.example.com/f/42",
  file_type: "application/pdf",
  period_from: "2026-08-01",
  period_to: "2026-08-31",
  closing_balance: null,
  currency_code: "CHF",
  status: "matched",
  model: null,
  match_window_days: 3,
  created_at: "2026-09-01T10:00:00Z",
});

for (const [title, own, heading] of [
  ["the file name follows", null, NEW],
  ["an own name stays, and the file name below it follows", "Kreditkarte", "Kreditkarte"],
] as const) {
  test(title, async ({ page }) => {
    const imp = statement(own);
    const asked: string[] = [];
    await stubSupabase(page, {
      ...DEFAULT_FIXTURES,
      tables: {
        ...DEFAULT_FIXTURES.tables,
        accounts: [{ id: "acc", name: "Visa", type: "credit_card", archived: false }],
      },
    });
    await stubServerFns(page, {
      getNextcloudStatus: () => ({ configured: true, connected: true }),
      listStatementImports: () => ({ imports: [imp] }),
      getStatementImport: () => ({ import: imp, lines: [], matched: {}, unmatched_app: [] }),
      refreshNextcloudNames: (body) => {
        asked.push(body);
        const changed = imp.file_name !== NEW;
        imp.file_name = NEW;
        return { attachments: [], imports: changed ? [ID] : [] };
      },
    });
    await page.goto(`/statements?import=${ID}`, { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: heading })).toBeVisible();
    await expect(page.getByText(NEW).first()).toBeVisible();
    await expect(page.getByText(OLD)).toHaveCount(0);
    expect(asked[0]).toContain(ID);
    // The changed name must not start another lookup, and so on forever.
    expect(asked).toHaveLength(1);
  });
}

test("attachments on /reconcile follow, with one request for all statements", async ({ page }) => {
  const file = {
    id: "0b6f3a52-7c1d-4e88-a3f0-5d2c9e7b1a64",
    transaction_id: null,
    source: "nextcloud",
    display_name: OLD,
    link_url: "https://cloud.example.com/f/42",
    added_at: "2026-12-20T10:00:00Z",
  };
  const row = (id: string, as_of: string) => ({
    id,
    account_id: "acc",
    as_of,
    statement_balance: 40,
    source: "manual",
    external_ref: null,
    note: null,
    status: "open",
    compensation_transaction_id: null,
    created_at: `${as_of}T10:00:00Z`,
    updated_at: `${as_of}T10:00:00Z`,
  });
  const asked: string[] = [];
  await stubSupabase(page, {
    ...DEFAULT_FIXTURES,
    tables: {
      ...DEFAULT_FIXTURES.tables,
      accounts: [{ id: "acc", name: "Bargeld", type: "cash", archived: false }],
      account_statements: [row("st-1", "2026-12-20"), row("st-2", "2026-11-20")],
      transaction_attachments: [file],
    },
  });
  await stubServerFns(page, {
    getNextcloudStatus: () => ({ configured: true, connected: true }),
    refreshNextcloudNames: (body) => {
      asked.push(body);
      const changed = file.display_name !== NEW;
      file.display_name = NEW;
      return { attachments: changed ? [file.id] : [], imports: [] };
    },
  });
  await page.goto("/reconcile", { waitUntil: "networkidle" });
  await expect(page.getByRole("link", { name: NEW })).toHaveCount(2);
  expect(asked).toHaveLength(1);
});
