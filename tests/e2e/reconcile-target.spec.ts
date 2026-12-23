import { test, expect, type Page } from "@playwright/test";
import { stubSupabase, USER_ID } from "./support/stub";
import { CATEGORIES, DEFAULT_FIXTURES } from "./support/fixtures";

/** Where a statement's difference is booked: the default category, or a chosen one. */

const scope = (id: string, name: string, closed_at: string | null = null) => ({
  ...CATEGORIES[1],
  id,
  name,
  group_id: null,
  is_scope: true,
  rolls_over: true,
  closed_at,
});

const statement = {
  id: "st-1",
  account_id: "a-cash",
  as_of: "2026-12-20",
  statement_balance: 40,
  source: "manual",
  external_ref: null,
  note: null,
  status: "open",
  compensation_transaction_id: null as string | null,
  created_at: "2026-12-20T10:00:00Z",
  updated_at: "2026-12-20T10:00:00Z",
};

const setup = (
  page: Page,
  opts: { computed: number; statement?: object; transactions?: unknown[] },
) =>
  stubSupabase(page, {
    tables: {
      ...DEFAULT_FIXTURES.tables,
      accounts: [
        {
          id: "a-cash",
          user_id: USER_ID,
          name: "Bargeld EUR",
          currency_code: "EUR",
          currency_symbol: "€",
          archived: false,
          sort_order: 0,
        },
      ],
      categories: [
        ...CATEGORIES,
        scope("c-trip", "Toskana"),
        scope("c-old", "Paris", "2026-10-01"),
      ],
      account_statements: [{ ...statement, ...opts.statement }],
      transactions: opts.transactions ?? [],
    },
    rpc: {
      ...DEFAULT_FIXTURES.rpc,
      account_balances_as_of: [{ id: "a-cash", balance: opts.computed }],
    },
  });

test("books the missing cash on the chosen scope", async ({ page }) => {
  const calls = await setup(page, { computed: 100 });
  await page.goto("/reconcile");
  await page.getByRole("button", { name: "Post compensation" }).click();

  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("60.00");
  const chip = (name: string) => dialog.getByRole("radio", { name }).filter({ visible: true });
  await expect(chip("Reconciliation adjustment")).toHaveAttribute("aria-checked", "true");
  await expect(chip("Paris")).toHaveCount(0);
  await chip("Toskana").click();
  await dialog.getByRole("button", { name: "Post", exact: true }).click();

  await expect
    .poll(() => calls.writes.find((w) => w.table === "transactions" && w.method === "POST")?.body)
    .toMatchObject({
      category_id: "c-trip",
      type: "expense",
      amount: 60,
      occurred_on: "2026-12-20",
    });
  expect(calls.writes.filter((w) => w.table === "categories")).toHaveLength(0);
});

test("a second compensation covers the first one and keeps its scope", async ({ page }) => {
  const calls = await setup(page, {
    // 60 were compensated; a receipt of 10 booked afterwards leaves 50 missing.
    computed: 30,
    statement: { status: "compensated", compensation_transaction_id: "t-comp" },
    transactions: [
      {
        id: "t-comp",
        occurred_on: "2026-12-20",
        amount: 60,
        type: "expense",
        category_id: "c-trip",
        source_account_id: "a-cash",
        destination_account_id: null,
        destination_amount: null,
      },
    ],
  });
  await page.goto("/reconcile");
  await page.getByRole("button", { name: "Post compensation" }).click();

  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("50.00");
  await expect(
    dialog.getByRole("radio", { name: "Toskana" }).filter({ visible: true }),
  ).toHaveAttribute("aria-checked", "true");
  await dialog.getByRole("button", { name: "Post", exact: true }).click();

  await expect
    .poll(() => calls.writes.find((w) => w.table === "transactions" && w.method === "POST")?.body)
    .toMatchObject({ category_id: "c-trip", type: "expense", amount: 50 });
});
