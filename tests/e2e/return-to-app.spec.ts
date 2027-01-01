import { test, expect, type Page } from "@playwright/test";
import { stubSupabase, USER_ID } from "./support/stub";
import { DEFAULT_FIXTURES } from "./support/fixtures";
import { stubServerFns } from "./support/serverFn";

/**
 * Another app opens /add filled in and waits behind it. Saving tells that app which
 * transaction it was and closes the tab.
 */

const APP = "https://docs.e2e.invalid";
const ADD =
  "/add?type=expense&amount=79.90&description=Swisscom+Rechnung+Oktober&note=%23swisscom" +
  `&occurred_on=2026-10-30&return_to=${encodeURIComponent(APP)}&return_ref=doc-1`;

const account = {
  id: "acc-1",
  user_id: USER_ID,
  name: "Privatkonto",
  currency_code: "CHF",
  currency_symbol: "CHF",
  opening_balance: 0,
  archived: false,
  sort_order: 0,
};

test("saving hands the transaction back and closes the tab", async ({ page, context, baseURL }) => {
  // The form lives in a second tab, so the stubs go on the context; they only use the
  // methods a page and a context share.
  const everywhere = context as unknown as Page;
  const calls = await stubSupabase(everywhere, {
    ...DEFAULT_FIXTURES,
    tables: { ...DEFAULT_FIXTURES.tables, accounts: [account], transactions: [] },
    live: ["transactions"],
  });
  await stubServerFns(everywhere, { notifyTransactionCreated: () => ({ ok: true }) });
  await context.route(`${APP}/**`, (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<script>
        window.heard = [];
        addEventListener("message", (e) => heard.push({ origin: e.origin, data: e.data }));
      </script>`,
    }),
  );
  await page.goto(`${APP}/review`);

  const opened = context.waitForEvent("page");
  await page.evaluate((url) => void window.open(url, "_blank"), `${baseURL}${ADD}`);
  const form = await opened;
  await expect(form.locator("#description")).toHaveValue("Swisscom Rechnung Oktober");

  const closed = form.waitForEvent("close");
  await form.getByRole("button", { name: "Save", exact: true }).click();
  await closed;

  const saved = calls.writes.find((w) => w.table === "transactions");
  expect(saved?.body).toMatchObject({
    amount: 79.9,
    description: "Swisscom Rechnung Oktober",
    note: "#swisscom",
    occurred_on: "2026-10-30",
    type: "expense",
  });
  expect(await page.evaluate(() => (window as unknown as { heard: unknown[] }).heard)).toEqual([
    {
      origin: new URL(baseURL ?? "").origin,
      data: {
        type: "cashflow:transaction-created",
        ref: "doc-1",
        transaction_id: expect.stringMatching(/^new-/),
        occurred_on: "2026-10-30",
      },
    },
  ]);
});
