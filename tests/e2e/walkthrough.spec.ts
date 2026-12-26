import { test, expect, type Page } from "@playwright/test";
import { STORAGE_KEY, stubSupabase, SUPABASE_HOST, USER_ID } from "./support/stub";
import { CATEGORIES, DEFAULT_FIXTURES, GROUPS, SETTINGS } from "./support/fixtures";

/** The first-start walkthrough: /start, then hints on the real screens. */

const ACCOUNT = {
  id: "a-1",
  user_id: USER_ID,
  name: "Main bank",
  type: "asset",
  opening_balance: 100,
  currency_code: "CHF",
  currency_symbol: "CHF",
  archived: false,
};

const setup = (
  page: Page,
  o: { step: string | null; accounts?: object[]; categories?: object[]; groups?: object[] },
) =>
  stubSupabase(page, {
    tables: {
      ...DEFAULT_FIXTURES.tables,
      settings: [{ ...SETTINGS[0], onboarding_step: o.step }],
      accounts: o.accounts ?? [],
      categories: o.categories ?? [],
      category_groups: o.groups ?? [],
      category_budgets: [],
    },
    rpc: { ...DEFAULT_FIXTURES.rpc, category_month_spending: [] },
    live: ["settings", "accounts", "categories", "category_groups", "transactions"],
  });

const hint = (page: Page, title: string) => page.getByRole("dialog", { name: title });
const heading = (page: Page, name: RegExp) => page.getByRole("heading", { name });

for (const [device, viewport] of [
  ["computer", { width: 1440, height: 900 }],
  ["phone", { width: 390, height: 844 }],
] as const) {
  test(`takes a new user from nothing to a first expense (${device})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const calls = await setup(page, { step: null });
    const saved = (table: string) =>
      calls.writes.filter((w) => w.table === table && w.method === "POST").map((w) => w.body);
    await page.goto("/");

    await expect(heading(page, /Where is your money/)).toBeVisible();
    await expect(page).toHaveURL(/\/start$/);
    await page.getByLabel("Name").fill("Salary account");
    await page.getByLabel("Balance today").fill("4'250.50");
    await page.getByRole("button", { name: "Another account" }).click();
    await expect(page.getByRole("listitem").filter({ hasText: "Salary account" })).toBeVisible();

    await page.getByRole("button", { name: "More options" }).click();
    await page.getByLabel("Name").fill("Visa");
    await page.getByLabel("Kind").click();
    await page.getByRole("option", { name: "Credit card" }).click();
    await page.getByLabel("Amount owed today").fill("300");
    // "Next" also saves what is still in the form.
    await page.getByRole("button", { name: "Next" }).click();

    await expect(heading(page, /What comes in/)).toBeVisible();
    expect(saved("accounts")).toMatchObject([
      { name: "Salary account", type: "asset", opening_balance: 4250.5, currency_code: "CHF" },
      { name: "Visa", type: "liability", opening_balance: -300 },
    ]);
    await expect(page.locator("canvas[data-celebrate=small]")).toBeAttached();

    await page.locator("#start-income-amount").fill("6000");
    await page.locator("#start-expense-amount").fill("400");
    await expect(page.getByText(/Not planned yet: CHF 5.600\.00/)).toBeVisible();
    await page.getByRole("button", { name: "Next" }).click();

    await expect(hint(page, "Your first expense")).toBeVisible();
    expect(saved("category_groups")).toMatchObject([{ kind: "income" }, { kind: "expense" }]);
    expect(saved("categories")).toMatchObject([
      { name: "Salary", allocated_budget: 6000, rolls_over: false },
      { name: "Groceries", allocated_budget: 400, rolls_over: false },
    ]);

    // The highlighted button itself works too, not only the one on the hint.
    await page.locator("[data-tour=add]").filter({ visible: true }).click();
    await expect(hint(page, "How much?")).toBeVisible();
    // The hint must not take the focus from the amount field.
    await page.keyboard.type("45.60");
    await hint(page, "How much?").getByRole("button", { name: "Next" }).click();
    await hint(page, "Paid from where?").getByRole("button", { name: "Next" }).click();
    await page
      .locator("[data-tour=category]")
      .getByRole("radio", { name: "Groceries" })
      .filter({ visible: true })
      .click();
    await hint(page, "What for?").getByRole("button", { name: "Next" }).click();
    await expect(hint(page, "Save")).toBeVisible();
    await page.getByRole("button", { name: "Save", exact: true }).click();

    await expect(page).toHaveURL(/\/envelopes/);
    expect(saved("transactions")).toMatchObject([{ amount: 45.6, type: "expense" }]);
    await hint(page, "This is what you have left").getByRole("button", { name: "Next" }).click();
    for (const title of [
      "Your money at a glance",
      "Every day",
      "When you're looking for something",
    ])
      await hint(page, title).getByRole("button", { name: "Next" }).click();
    await expect(page.locator("canvas[data-celebrate=big]")).toBeAttached();
    await hint(page, "You did it!").getByRole("button", { name: "Done" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(calls.writes.filter((w) => w.table === "settings").at(-1)?.body).toEqual({
      onboarding_step: "done",
    });
  });
}

test("leaves a user who already has accounts alone", async ({ page }) => {
  const calls = await setup(page, { step: null, accounts: [ACCOUNT] });
  await page.goto("/");
  await expect(heading(page, /Dashboard|Overview/)).toBeVisible();
  await expect(page.getByText("Main bank").first()).toBeVisible();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(calls.writes.filter((w) => w.table === "settings")).toHaveLength(0);
});

test("a direct link still opens its page", async ({ page }) => {
  await setup(page, { step: null });
  await page.goto("/envelopes");
  await expect(heading(page, /Envelopes|Budgets/).first()).toBeVisible();
  await expect(page).toHaveURL(/\/envelopes/);
});

test("continues where the user stopped and creates nothing twice", async ({ page }) => {
  const calls = await setup(page, {
    step: "budgets",
    accounts: [ACCOUNT],
    categories: [CATEGORIES[0]],
    groups: [GROUPS[0]],
  });
  await page.goto("/");
  await expect(heading(page, /What comes in/)).toBeVisible();
  await expect(page.getByText("Already set up")).toHaveCount(1);
  await expect(page.locator("#start-income-amount")).toHaveCount(0);
  await page.locator("#start-expense-amount").fill("400");
  await page.getByRole("button", { name: "Next" }).click();
  await expect(hint(page, "Your first expense")).toBeVisible();
  expect(calls.writes.filter((w) => w.table === "categories")).toHaveLength(1);
  expect(calls.writes.filter((w) => w.table === "category_groups")).toHaveLength(1);

  // On a page outside the tour it waits in the corner.
  await page.goto("/insights");
  await page.getByRole("button", { name: "Continue the walkthrough" }).click();
  await expect(hint(page, "Your first expense")).toBeVisible();
  await page.getByRole("button", { name: "End the walkthrough" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("every step can be skipped, without confetti", async ({ page }) => {
  const calls = await setup(page, { step: null });
  await page.goto("/");
  await page.getByRole("button", { name: "Skip this step" }).click();
  await expect(heading(page, /What comes in/)).toBeVisible();
  await page.getByRole("button", { name: "Skip this step" }).click();
  await hint(page, "Your first expense").getByRole("button", { name: "Skip this step" }).click();
  // Without a budget there is nothing to point at, so the hint stands on its own.
  await expect(hint(page, "This is what you have left")).toBeVisible();
  await expect(page.locator("canvas[data-celebrate]")).toHaveCount(0);
  expect(calls.writes.filter((w) => w.table !== "settings")).toHaveLength(0);
});

test("starts again from the account menu", async ({ page }) => {
  const calls = await setup(page, { step: "done", accounts: [ACCOUNT] });
  await page.goto("/");
  await page.getByRole("button", { name: "Account", exact: true }).click();
  await page.getByRole("menuitem", { name: "Start the walkthrough" }).click();
  await expect(heading(page, /Where is your money/)).toBeVisible();
  await expect(page.getByRole("listitem").filter({ hasText: "Main bank" })).toBeVisible();
  await page.getByRole("button", { name: "Next" }).click();
  await expect(heading(page, /What comes in/)).toBeVisible();
  expect(calls.writes.filter((w) => w.table === "accounts")).toHaveLength(0);
});

test("shows a check mark instead of confetti with reduced motion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await setup(page, { step: "accounts", accounts: [ACCOUNT] });
  await page.goto("/");
  await page.getByRole("button", { name: "Next" }).click();
  await expect(page.locator("[data-celebrate=check]")).toBeAttached();
  await expect(page.locator("canvas[data-celebrate]")).toHaveCount(0);
});

test("the next user in the same tab does not get the last one's data", async ({ page }) => {
  await setup(page, { step: "done", accounts: [ACCOUNT] });
  await page.goto("/");
  await expect(page.getByText("Main bank").first()).toBeVisible();

  // From here on the backend answers for a second, new user.
  const other = "22222222-2222-2222-2222-222222222222";
  const answer = (path: string, body: unknown) =>
    page.route(`https://${SUPABASE_HOST}${path}`, (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) }),
    );
  await answer("/rest/v1/settings**", { ...SETTINGS[0], id: "s-2", onboarding_step: null });
  await answer("/rest/v1/accounts**", []);
  await answer("/rest/v1/account_balances**", []);
  await answer("/auth/v1/token**", {
    access_token: "second-access-token",
    refresh_token: "second-refresh-token",
    token_type: "bearer",
    expires_in: 3600,
    user: {
      id: other,
      aud: "authenticated",
      role: "authenticated",
      email: "second@example.invalid",
      app_metadata: { provider: "email", providers: ["email"] },
      user_metadata: {},
      identities: [],
      created_at: "2026-01-01T00:00:00Z",
    },
  });
  await page.getByRole("button", { name: "Account", exact: true }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await page.locator("#email-in").fill("second@example.invalid");
  await page.locator("#pw-in").fill("not-a-secret");
  await page.locator("form:has(#pw-in) button[type=submit]").click();

  await expect(heading(page, /Where is your money/)).toBeVisible();
  await expect(page.getByText("Main bank")).toHaveCount(0);
  expect(await page.evaluate((k) => localStorage.getItem(k), STORAGE_KEY)).toContain(other);
});
