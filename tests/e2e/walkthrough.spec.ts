import { test, expect, type Page } from "@playwright/test";
import { STORAGE_KEY, stubSupabase, SUPABASE_HOST, USER_ID } from "./support/stub";
import { CATEGORIES, DEFAULT_FIXTURES, GROUPS, SETTINGS, month } from "./support/fixtures";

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
  o: {
    step: string | null;
    accounts?: object[];
    categories?: object[];
    groups?: object[];
    sweepTarget?: string;
  },
) =>
  stubSupabase(page, {
    tables: {
      ...DEFAULT_FIXTURES.tables,
      settings: [
        {
          ...SETTINGS[0],
          onboarding_step: o.step,
          default_sweep_category_id: o.sweepTarget ?? null,
        },
      ],
      accounts: o.accounts ?? [],
      categories: o.categories ?? [],
      category_groups: o.groups ?? [],
      category_budgets: [],
    },
    rpc: { ...DEFAULT_FIXTURES.rpc, category_month_spending: [] },
    live: [
      "settings",
      "accounts",
      "categories",
      "category_groups",
      "transactions",
      "recurring_rules",
    ],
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
    await expect(page.getByText("Please pick your currency first.")).toBeVisible();
    expect(saved("accounts")).toHaveLength(0);
    await page.getByRole("button", { name: "CHF", exact: true }).click();
    await expect(page.getByRole("button", { name: "CHF", exact: true })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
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
    await page.getByRole("button", { name: "Another budget" }).click();
    // The new row has the focus, so its name can be typed right away.
    await page.keyboard.type("Rent");
    await page.locator("#start-expense-2-amount").fill("1500");
    // A row that stays empty is no reason to complain.
    await page.getByRole("button", { name: "Another budget" }).click();
    await page.locator("#start-savings-amount").fill("200");
    await expect(page.getByText(/Not planned yet: CHF 3.900\.00/)).toBeVisible();
    await page.getByRole("button", { name: "Next" }).click();

    await expect(hint(page, "Your first expense")).toBeVisible();
    expect(saved("category_groups")).toMatchObject([
      { kind: "income" },
      { kind: "expense" },
      { kind: "savings" },
    ]);
    expect(saved("categories")).toMatchObject([
      { name: "Salary", allocated_budget: 6000, rolls_over: false },
      { name: "Groceries", allocated_budget: 400, rolls_over: false },
      { name: "Rent", allocated_budget: 1500, rolls_over: false },
      { name: "Savings", allocated_budget: 200, rolls_over: true },
    ]);
    // Leftovers go to the savings budget. The stub names a row after its place among the writes.
    const savingsId = `new-${calls.writes.findIndex((w) => (w.body as { name?: string }).name === "Savings" && w.table === "categories") + 1}`;
    expect(calls.writes.filter((w) => w.table === "settings").map((w) => w.body)).toContainEqual({
      default_sweep_category_id: savingsId,
    });
    // This month's salary is in the balance already, so the plan starts next month.
    expect(
      calls.rpc.filter((r) => r.name === "set_category_budget").map((r) => r.body),
    ).toMatchObject([
      { p_month: month(1), p_amount: 6000, p_scope: "month" },
      { p_month: month(0), p_amount: 0, p_scope: "month" },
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
    // Neither the hint nor saving lets an expense through without a description.
    const what = hint(page, "What was it?");
    await what.getByRole("button", { name: "Next" }).click();
    await expect(what.getByRole("alert")).toHaveText("Please enter a description first.");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    expect(saved("transactions")).toHaveLength(0);
    await page.locator("#description").fill("Coffee with Anja");
    await what.getByRole("button", { name: "Next" }).click();
    await page.locator("#note").fill("#happy-coffee");
    await hint(page, "Note and tags").getByRole("button", { name: "Next" }).click();
    await hint(page, "When was it?").getByRole("button", { name: "Next" }).click();
    await expect(page.locator("[data-tour-ring=impact]")).toBeVisible();
    await hint(page, "This is what changes").getByRole("button", { name: "Next" }).click();
    await expect(hint(page, "Save")).toBeVisible();
    await page.getByRole("button", { name: "Save", exact: true }).click();

    await expect(page).toHaveURL(/\/envelopes/);
    expect(saved("transactions")).toMatchObject([
      { amount: 45.6, type: "expense", description: "Coffee with Anja", note: "#happy-coffee" },
    ]);
    await hint(page, "This is what you have left").getByRole("button", { name: "Next" }).click();
    await hint(page, "Budgets are a plan").getByRole("button", { name: "Next" }).click();
    const sweep = hint(page, "What happens at month-end");
    await expect(sweep).toContainText("counts towards “Savings”");
    await sweep.getByRole("button", { name: "Next" }).click();
    for (const title of [
      "Your money at a glance",
      "Every day",
      "When you're looking for something",
    ])
      await hint(page, title).getByRole("button", { name: "Next" }).click();
    await expect(page.locator("canvas[data-celebrate=big]")).toBeAttached();
    // The salary can wait: the guide stays on the overview.
    await hint(page, "You did it!").getByRole("button", { name: "Later" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(calls.writes.filter((w) => w.table === "settings").at(-1)?.body).toEqual({
      onboarding_step: "done",
    });
    await expect(heading(page, /Your next steps/)).toBeVisible();
    await page.getByRole("button", { name: "Start", exact: true }).first().click();

    await expect(page).toHaveURL(/guide=salary/);
    await expect(hint(page, "A new rule")).toBeVisible();
    await page.locator("[data-tour=rule-add]").click();
    const name = hint(page, "Name of the rule");
    await expect(page.locator("[data-tour=rule-name] input")).toHaveValue("Salary");
    await name.getByRole("button", { name: "Next" }).click();
    await expect(page.locator("[data-tour=rule-amount] input")).toHaveValue("6000.00");
    for (const title of [
      "Type and amount",
      "Different every month?",
      "Into which account?",
      "Which budget?",
      "Description",
      "Note and tags",
      "How often?",
    ])
      await hint(page, title).getByRole("button", { name: "Next" }).click();
    // A menu opened from the dialog lies above the dimmed page and can be used.
    await page.locator("[data-tour=rule-day]").getByRole("combobox").first().click();
    await page.getByRole("option", { name: "End of month" }).click();
    for (const title of [
      "On which day?",
      "For which month?",
      "Starting when?",
      "Book by itself?",
      "Preview",
    ])
      await hint(page, title).getByRole("button", { name: "Next" }).click();
    await page.locator("[data-tour=rule-save]").click();
    await hint(page, "Your salary is set up").getByRole("button", { name: "Done" }).click();
    expect(saved("recurring_rules")).toMatchObject([
      {
        name: "Salary",
        description: "Salary ${date:MMMM yyyy}",
        type: "income",
        amount: 6000,
        execution_day_rule: "LastDay",
        execution_weekend_adjustment: "PreviousBusinessDay",
      },
    ]);
    // The salary is ticked off, the subscription is next.
    await expect(page.getByText("Set up your monthly salary · done")).toBeVisible();
    await page.getByRole("button", { name: "Start", exact: true }).first().click();
    await expect(page).toHaveURL(/guide=subscription/);
    await expect(hint(page, "A new rule")).toBeVisible();
    await page.locator("[data-tour=rule-add]").click();
    await expect(page.locator("[data-tour=rule-name] input")).toHaveValue("Netflix");
    await hint(page, "Which subscription?").getByRole("button", { name: "Next" }).click();
    const cost = hint(page, "What does it cost?");
    await cost.getByRole("button", { name: "Next" }).click();
    await expect(cost.getByRole("alert")).toHaveText("Please enter an amount first.");
    await page.locator("[data-tour=rule-amount] input").fill("20.90");
    for (const title of [
      "What does it cost?",
      "How do you pay?",
      "Which budget?",
      "Text with placeholders",
      "How often?",
    ])
      await hint(page, title).getByRole("button", { name: "Next" }).click();
    // The period starts on the day of the payment, also when that changes.
    await page.locator("[data-tour=rule-day] input").fill("8");
    await hint(page, "Execution: when do you pay?").getByRole("button", { name: "Next" }).click();
    await expect(page.locator("[data-tour=rule-period] input")).toHaveValue("8");
    for (const title of ["Reporting period: what do you pay for?", "Preview"]) {
      // Tall fields: the hint has to fit on a phone as well.
      await expect(hint(page, title)).toBeInViewport({ ratio: 1 });
      await hint(page, title).getByRole("button", { name: "Next" }).click();
    }
    await page.locator("[data-tour=rule-save]").click();
    await hint(page, "Your subscription is set up").getByRole("button", { name: "Done" }).click();
    expect(saved("recurring_rules")[1]).toMatchObject({
      name: "Netflix",
      type: "expense",
      amount: 20.9,
      execution_day_of_month: 8,
      period_day_of_month: 8,
      description: "Netflix ${periodFrom:dd.MM.} – ${periodTo:dd.MM.yyyy}",
    });

    await page.getByRole("button", { name: "Start", exact: true }).click();
    await expect(page).toHaveURL(/scopes\?guide=scope/);
    await hint(page, "What is a scope?").getByRole("button", { name: "Next" }).click();
    const event = hint(page, "What is it for?");
    await event.getByRole("button", { name: "Next" }).click();
    await expect(event.getByRole("alert")).toHaveText("Please enter a name first.");
    await page.locator("[data-tour=scope-name] input").fill("Italy");
    await event.getByRole("button", { name: "Next" }).click();
    // The savings budget from the walkthrough is proposed to pay for it.
    await expect(page.locator("[data-tour=scope-funding]")).toContainText("Savings");
    await hint(page, "What pays for it?").getByRole("button", { name: "Next" }).click();
    await page.locator("[data-tour=scope-planned] input").fill("1200");
    await hint(page, "How much may it cost?").getByRole("button", { name: "Next" }).click();
    await expect(hint(page, "Create")).toBeVisible();
    await page.locator("[data-tour=scope-create]").click();
    for (const title of [
      "The total grows here",
      "Activate it when it starts",
      "Close it when everything is paid",
    ]) {
      await expect(hint(page, title)).toBeInViewport({ ratio: 1 });
      await hint(page, title).getByRole("button", { name: "Next" }).click();
    }
    await hint(page, "Your scope is ready").getByRole("button", { name: "Done" }).click();
    expect(saved("categories").at(-1)).toMatchObject({
      name: "Italy",
      is_scope: true,
      allocated_budget: 1200,
      funding_category_id: savingsId,
    });

    // Done, so the list has nothing left to offer.
    await expect(heading(page, /Dashboard|Overview/)).toBeVisible();
    await expect(heading(page, /Your next steps/)).toHaveCount(0);
  });
}

test("keeps the first account and the budgets in the currency the user picks", async ({ page }) => {
  const calls = await setup(page, { step: null });
  await page.goto("/");
  await page.getByRole("button", { name: "EUR", exact: true }).click();
  await page.getByLabel("Name").fill("Giro");
  await page.getByLabel("Balance today").fill("100");
  await page.getByRole("button", { name: "Next" }).click();
  await page.locator("#start-income-amount").fill("3000");
  await expect(page.getByText(/Not planned yet: € 3.000\.00/)).toBeVisible();
  // Something is kept in it now, so it is not offered any more.
  await expect(page.getByRole("button", { name: "EUR", exact: true })).toHaveCount(0);
  const at = (match: object) =>
    calls.writes.findIndex((w) =>
      Object.entries(match).every(([k, v]) => (w.body as Record<string, unknown>)[k] === v),
    );
  expect(at({ currency_code: "EUR", currency_symbol: "€" })).toBeLessThan(at({ name: "Giro" }));
  expect(calls.writes.filter((w) => w.table === "accounts")[0]!.body).toMatchObject({
    currency_code: "EUR",
  });
});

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

test("goes without a savings budget, and an extra row needs a name", async ({ page }) => {
  const calls = await setup(page, { step: "budgets", accounts: [ACCOUNT] });
  await page.goto("/");
  await page.locator("#start-income-amount").fill("6000");
  await page.getByRole("switch", { name: "Set up savings" }).click();
  await expect(page.locator("#start-savings-amount")).toHaveCount(0);
  await page.getByRole("button", { name: "Another budget" }).click();
  await page.locator("#start-expense-2-amount").fill("50");
  await page.getByRole("button", { name: "Next" }).click();
  await expect(page.getByText("Please enter a name.")).toBeVisible();
  await page.locator("#start-expense-2-name").fill("Gym");
  await page.getByRole("button", { name: "Remove Groceries" }).click();
  await page.getByRole("button", { name: "Next" }).click();
  await expect(hint(page, "Your first expense")).toBeVisible();
  expect(calls.writes.filter((w) => w.table === "categories").map((w) => w.body)).toMatchObject([
    { name: "Salary" },
    { name: "Gym" },
  ]);
  expect(
    calls.writes.filter((w) => "default_sweep_category_id" in (w.body as object)),
  ).toHaveLength(0);
});

test("an error halfway is completed by the next try, without duplicates", async ({ page }) => {
  const calls = await setup(page, { step: "budgets", accounts: [ACCOUNT] });
  // Both follow-up writes fail once.
  const failOnce = async (path: string, applies: (body: string) => boolean) => {
    let failed = false;
    await page.route(`https://${SUPABASE_HOST}/rest/v1/${path}`, (route) => {
      if (failed || !applies(route.request().postData() ?? "")) return route.fallback();
      failed = true;
      return route.fulfill({ status: 400, json: { message: `${path} failed` } });
    });
  };
  await failOnce("rpc/set_category_budget", () => true);
  await failOnce("settings**", (body) => body.includes("default_sweep_category_id"));
  await page.goto("/");
  await page.locator("#start-income-amount").fill("6000");
  await page.locator("#start-expense-amount").fill("400");
  const next = page.getByRole("button", { name: "Next" });
  await next.click();
  await expect(page.getByText("rpc/set_category_budget failed")).toBeVisible();
  await next.click();
  await expect(page.getByText("settings** failed")).toBeVisible();
  await next.click();
  await expect(hint(page, "Your first expense")).toBeVisible();

  expect(calls.writes.filter((w) => w.table === "categories").map((w) => w.body)).toMatchObject([
    { name: "Salary" },
    { name: "Groceries" },
    { name: "Savings" },
  ]);
  expect(
    calls.rpc.filter((r) => r.name === "set_category_budget").map((r) => r.body),
  ).toMatchObject([{ p_amount: 6000 }, { p_amount: 0 }]);
  expect(
    calls.writes.filter((w) => "default_sweep_category_id" in (w.body as object)),
  ).toHaveLength(1);
});

test("leaves the savings of someone who has them alone", async ({ page }) => {
  const calls = await setup(page, {
    step: "budgets",
    accounts: [ACCOUNT],
    groups: GROUPS,
    categories: [...CATEGORIES, { ...CATEGORIES[2], id: "c-pot", name: "Pot", rolls_over: true }],
    sweepTarget: "c-pot",
  });
  await page.goto("/");
  await expect(page.getByRole("listitem").filter({ hasText: "Pot" })).toBeVisible();
  await expect(page.getByRole("switch")).toHaveCount(0);
  await page.getByRole("button", { name: "Next" }).click();
  await expect(hint(page, "Your first expense")).toBeVisible();
  expect(calls.writes.filter((w) => w.table !== "settings")).toHaveLength(0);
});

test("shows amounts during the walkthrough on a device that hides them", async ({ page }) => {
  await page.addInitScript(() =>
    window.localStorage.setItem("cashflow.dashboard.privacy-hidden", "true"),
  );
  await setup(page, { step: "expense", accounts: [ACCOUNT] });
  await page.goto("/");
  await expect(hint(page, "Your first expense")).toBeVisible();
  const shown = page.locator("[data-dashboard-private=visible]").first();
  const hidden = page.locator("[data-dashboard-private=hidden]").first();
  await expect(shown).toBeAttached();
  await expect(hidden).toHaveCount(0);
  // The button still works, and afterwards the device's own setting counts again.
  await page.getByRole("button", { name: "Hide dashboard amounts" }).click();
  await expect(hidden).toBeAttached();
  await page.getByRole("button", { name: "Show dashboard amounts" }).click();
  await expect(hidden).toHaveCount(0);
  await page.evaluate(() => localStorage.setItem("cashflow.dashboard.privacy-hidden", "true"));
  await page.reload();
  await expect(shown).toBeAttached();
  await page.getByRole("button", { name: "End the walkthrough" }).click();
  await expect(hidden).toBeAttached();
});

test("the list of guides can be hidden and brought back", async ({ page }) => {
  await setup(page, { step: "done", accounts: [ACCOUNT] });
  await page.goto("/");
  await page.getByRole("button", { name: "Hide the list" }).click();
  await expect(heading(page, /Your next steps/)).toHaveCount(0);
  await page.getByRole("button", { name: "Account", exact: true }).click();
  await page.getByRole("menuitem", { name: "Guides" }).click();
  await expect(heading(page, /Your next steps/)).toBeVisible();

  // Closing the dialog leads back to its button; ending the guide to the overview.
  await page.getByRole("button", { name: "Start", exact: true }).first().click();
  await page.locator("[data-tour=rule-add]").click();
  await expect(hint(page, "Name of the rule")).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(hint(page, "A new rule")).toBeVisible();
  await page.getByRole("button", { name: "End the guide" }).click();
  await expect(heading(page, /Your next steps/)).toBeVisible();
});

test("a long-time user does not get the list of guides", async ({ page }) => {
  await setup(page, { step: null, accounts: [ACCOUNT] });
  await page.goto("/");
  await expect(page.getByText("Main bank").first()).toBeVisible();
  await expect(heading(page, /Your next steps/)).toHaveCount(0);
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
