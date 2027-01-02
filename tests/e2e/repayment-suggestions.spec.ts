import { test, expect, type Page } from "@playwright/test";
import { stubSupabase, USER_ID } from "./support/stub";
import { DEFAULT_FIXTURES } from "./support/fixtures";
import { stubServerFns } from "./support/serverFn";

/** Payments that look like somebody paying back a shared expense. */

const WHAT = "Scout camp dinner";
const why = { kind: "amount", n: 7 };
const account = {
  id: "acc-1",
  user_id: USER_ID,
  name: "Konto",
  type: "bank",
  archived: false,
  currency_code: "CHF",
  currency_symbol: "CHF",
  opening_balance: 0,
};
const dinner = {
  id: "t-dinner",
  user_id: USER_ID,
  type: "expense",
  description: WHAT,
  occurred_on: "2026-08-08",
  amount: 150,
  is_reimbursable: true,
  reimbursable_status: "open",
  reimbursable_counterparty: null,
  category_id: "c-food",
  source_account_id: account.id,
};
const tables = {
  ...DEFAULT_FIXTURES.tables,
  accounts: [account],
  transactions: [dinner],
  // Eight of twelve people have paid: CHF 54.00 is left.
  transaction_reimbursements: [
    { original_transaction_id: "t-dinner", settling_transaction_id: "t-old", amount: 96 },
  ],
};

const imp = {
  id: "imp-1",
  account_id: account.id,
  name: "August 2026",
  file_name: "August.pdf",
  file_source: "none",
  period_from: "2026-08-01",
  period_to: "2026-08-31",
  closing_balance: null,
  currency_code: "CHF",
  status: "matched",
  match_window_days: 3,
  created_at: "2026-09-01T10:00:00Z",
};
const line = (n: number, name: string, over: Record<string, unknown> = {}) => ({
  id: `l-${n}`,
  line_no: n,
  booking_date: "2026-08-10",
  value_date: null,
  description: `TWINT ${name.toUpperCase()}`,
  amount: 12,
  match_status: "unmatched",
  matched_transaction_id: null,
  suggested_description: `${name} pays back`,
  suggested_category_id: null,
  suggested_tags: [],
  suggested_repays_id: "t-dinner",
  suggested_repays_reason: why,
  ...over,
});
const none = { suggested_repays_id: null, suggested_repays_reason: null };
const lines = [
  line(1, "Anna"),
  line(2, "Marco"),
  line(3, "Jana"),
  line(4, "Peter", { amount: 25, ...none }),
  line(5, "Migros", { amount: -43.2, ...none }),
  line(6, "Lea", { match_status: "exact", matched_transaction_id: "t-lea" }),
];

async function openStatement(page: Page) {
  const calls = await stubSupabase(page, {
    ...DEFAULT_FIXTURES,
    tables,
    rpc: { ...DEFAULT_FIXTURES.rpc, link_repayment: 12 },
  });
  const sent: string[] = [];
  await stubServerFns(page, {
    listStatementImports: () => ({ imports: [imp] }),
    getStatementImport: () => ({
      import: imp,
      lines,
      matched: { "t-lea": { occurred_on: "2026-08-10", amount: 12, description: "Lea" } },
      unmatched_app: [],
    }),
    commitStatementLines: (body) => {
      sent.push(body);
      return { results: [{ line_id: "l-1", ok: true }] };
    },
    rematchStatementImport: () => ({}),
  });
  await page.goto("/statements?import=imp-1", { waitUntil: "networkidle" });
  const row = (name: string) => page.locator("li").filter({ hasText: `TWINT ${name}` });
  return { calls, sent, row };
}

test("statement: a link waits for booking and goes along with it", async ({ page }) => {
  const { sent, row, calls } = await openStatement(page);
  const anna = row("ANNA");
  await expect(anna).toContainText(`Repays: ${WHAT}?`);
  await expect(anna).toContainText("Same amount as 7 others who paid back");
  await expect(anna).toContainText("54.00 of");
  await expect(page.getByText(`3 payments look like repayments of ${WHAT}`)).toBeVisible();

  await anna.getByRole("button", { name: "Link", exact: true }).click();
  await expect(anna).toContainText(`Will repay: ${WHAT}`);
  await expect(anna.getByRole("combobox").filter({ hasText: "Lebensmittel" })).toBeVisible();
  // What Anna pays is no longer open for the others.
  await expect(row("MARCO")).toContainText("42.00 of");
  await expect(page.getByText(`2 more payments look like repayments of ${WHAT}`)).toBeVisible();
  expect(calls.rpc.filter((c) => c.name === "link_repayment")).toHaveLength(0);

  // "Create" opens the form with the link set.
  await expect(anna.getByRole("link", { name: "Create" })).toHaveAttribute(
    "href",
    /reimburse_for=t-dinner/,
  );

  await page.getByRole("button", { name: "Book selected (1)" }).click();
  await expect.poll(() => sent.join("")).toContain("t-dinner");
});

test("statement: link all, take one back, dismiss, pick by hand", async ({ page }) => {
  const { row, calls } = await openStatement(page);
  await page.getByRole("button", { name: "Link all 3" }).click();
  await expect(page.getByRole("button", { name: "Book selected (3)" })).toBeEnabled();
  await expect(page.getByText(`Will repay: ${WHAT}`)).toHaveCount(3);

  await row("JANA").getByRole("button", { name: "Remove link" }).click();
  await row("JANA").getByRole("button", { name: "Dismiss suggestion" }).click();
  await expect(row("JANA").getByRole("button", { name: "Link to an expense" })).toBeVisible();
  await expect
    .poll(() => calls.writes.at(-1))
    .toMatchObject({ table: "statement_import_lines", body: { suggested_repays_id: null } });

  await row("PETER").getByRole("button", { name: "Link to an expense" }).click();
  await page.getByRole("option", { name: new RegExp(WHAT) }).click();
  await expect(row("PETER")).toContainText(`Will repay: ${WHAT}`);
  // Money going out repays nothing here.
  await expect(row("MIGROS").getByRole("button", { name: /Link/ })).toHaveCount(0);
});

test("statement: a payment that is booked already is linked at once", async ({ page }) => {
  const { row, calls } = await openStatement(page);
  await row("LEA").getByRole("button", { name: "Link now" }).click();
  await expect
    .poll(() => calls.rpc.find((c) => c.name === "link_repayment")?.body)
    .toEqual({ p_user_id: USER_ID, p_original_id: "t-dinner", p_settling_id: "t-lea" });
});

const pending = (id: string, description: string) => ({
  id,
  user_id: USER_ID,
  occurred_on: "2026-08-10",
  status: "pending",
  type: "income",
  amount: 12,
  description,
  source_account_id: account.id,
  category_id: null,
  external_source: "FinReader",
  note: null,
  suggested_tags: [],
  is_reimbursable: false,
  repays_transaction_id: null,
  repays_pending_id: null,
  suggested_repays_id: "t-dinner",
  suggested_repays_reason: { kind: "person", who: "Anna" },
  created_at: "2026-08-10T10:00:00Z",
});

for (const view of ["table", "cards"] as const) {
  test(`pending, ${view}: linking is saved on the entry`, async ({ page }) => {
    await page.addInitScript((v) => localStorage.setItem("pending.view", v), view);
    const calls = await stubSupabase(page, {
      ...DEFAULT_FIXTURES,
      tables: {
        ...tables,
        pending_transactions: [pending("p-1", "Anna"), pending("p-2", "Marco")],
      },
      live: ["pending_transactions"],
    });
    await stubServerFns(page, {
      enrichPendingTransactions: () => ({ rows: 0, history: 0, ai: 0, repayments: 0 }),
    });
    await page.goto("/pending", { waitUntil: "networkidle" });
    await expect(page.getByText("Anna owes you this").first()).toBeVisible();

    if (view === "table") {
      await page.getByRole("button", { name: "Link all 2" }).click();
      await expect(page.getByRole("button", { name: "Confirm (2)" })).toBeEnabled();
      await expect(page.getByText(`Will repay: ${WHAT}`)).toHaveCount(2);
    } else {
      await page.getByRole("button", { name: "Link", exact: true }).first().click();
      await expect(page.getByText(`Will repay: ${WHAT}`)).toHaveCount(1);
    }
    expect(calls.writes.map((w) => w.body)).toContainEqual({
      repays_transaction_id: "t-dinner",
      repays_pending_id: null,
    });
    expect(calls.rpc.filter((c) => c.name.startsWith("confirm"))).toHaveLength(0);
  });
}
