import { test, expect, type Page } from "@playwright/test";
import { stubSupabase } from "./support/stub";
import { DEFAULT_FIXTURES } from "./support/fixtures";
import { stubServerFns } from "./support/serverFn";

/** The chat prepares bookings; only the button on its card carries them out. */

const entry = (id: string, description: string) => ({
  id,
  args: { type: "income", amount: 12, date: "2026-12-30", account: "Konto", description },
  type: "income",
  amount: 12,
  currency: "CHF",
  date: "2026-12-30",
  account: "Konto",
  to_account: null,
  category: "Food",
  description,
  note: null,
  received: null,
  person: null,
  repays: "Scout camp dinner",
});
const ANNA = "aaaaaaaa-0000-4000-8000-000000000001";
const MARCO = "aaaaaaaa-0000-4000-8000-000000000002";

async function askChat(page: Page, action: unknown, booked: string[] = []) {
  await stubSupabase(page, {
    ...DEFAULT_FIXTURES,
    tables: { ...DEFAULT_FIXTURES.tables, transactions: booked.map((id) => ({ id })) },
  });
  const sent: string[] = [];
  await stubServerFns(page, {
    getNextcloudStatus: () => ({ connected: false }),
    listConversations: () => ({ conversations: [] }),
    listAIEndpoints: () => ({
      endpoints: [{ id: "e-1", name: "Test", model: "m", enabled: true, cap_tools: true }],
      bindings: [],
    }),
    bookChatEntries: (body) => {
      sent.push(body);
      return {
        results: [
          { id: ANNA, ok: true },
          { id: MARCO, ok: false, error: "nothing is left open on this expense" },
        ],
      };
    },
    applyChatChanges: (body) => {
      sent.push(body);
      return { results: [{ id: ANNA, ok: false, error: "This changed in the meantime." }] };
    },
    chat: () => ({
      conversation_id: null,
      message: { text: "Ready for you to check.", action, notices: [] },
      attachments: [],
      endpoint: null,
    }),
  });
  await page.goto("/assistant", { waitUntil: "networkidle" });
  await page.getByRole("textbox").last().fill("Book them");
  await page.getByRole("textbox").last().press("Enter");
  await expect(page.getByText("Ready for you to check.")).toBeVisible();
  return sent;
}

test("nothing is booked until the button is pressed, and errors stay on the entry", async ({
  page,
}) => {
  const sent = await askChat(page, {
    kind: "book_entries",
    label: "Book",
    entries: [entry(ANNA, "Anna"), entry(MARCO, "Marco")],
  });
  await expect(page.getByText("Not booked yet. Check the entries:")).toBeVisible();
  await expect(page.getByText("Will repay: Scout camp dinner")).toHaveCount(2);
  expect(sent).toHaveLength(0);

  await page.getByRole("button", { name: "Book (2)" }).click();
  await expect(page.getByText("nothing is left open on this expense")).toBeVisible();
  expect(sent.join("")).toContain(ANNA);
});

test("an entry that is booked already is not offered again", async ({ page }) => {
  await askChat(
    page,
    { kind: "book_entries", label: "Book", entries: [entry(ANNA, "Anna"), entry(MARCO, "Marco")] },
    [ANNA],
  );
  await expect(page.getByText("Booked", { exact: true })).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Book (1)" })).toBeEnabled();
});

test("proposals lead to Pending", async ({ page }) => {
  await askChat(page, { kind: "open_pending", label: "Open Pending" });
  await page.getByRole("button", { name: "Open Pending" }).click();
  await expect(page).toHaveURL(/\/pending/);
});

test("a change shows old and new values, and a deletion says it is final", async ({ page }) => {
  const item = { title: "Coop", details: ["2026-12-30", "−CHF 45.00", "Konto"] };
  const sent = await askChat(page, {
    kind: "apply_changes",
    label: "Apply",
    changes: [
      {
        id: ANNA,
        tool: "update_transaction",
        args: "{}",
        items: [
          {
            ...item,
            changes: [
              { field: "amount", from: "CHF 45.00", to: "CHF 54.00" },
              { field: "category", from: null, to: "Household" },
            ],
          },
        ],
        warnings: [],
      },
      {
        id: MARCO,
        tool: "delete_transactions",
        args: "{}",
        items: [{ ...item, title: "Coop twice" }],
        warnings: ["no_undo"],
      },
      {
        id: "00000000-0000-4000-8000-0000000000cc",
        tool: "save_account",
        args: "{}",
        items: [
          {
            title: "Visa",
            details: [],
            changes: [
              { field: "type", from: null, to: "liability" },
              { field: "archived", from: "yes", to: "no" },
            ],
          },
        ],
        warnings: [],
      },
    ],
  });
  await expect(page.getByText("Nothing changed yet. Check what would happen:")).toBeVisible();
  await expect(page.getByText("CHF 54.00")).toBeVisible();
  await expect(page.getByText("This cannot be undone.")).toBeVisible();
  await expect(page.getByText("Type: Liability")).toBeVisible();
  await expect(page.getByText("Archived: yes → no")).toBeVisible();
  expect(sent).toHaveLength(0);
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });

  await page.getByRole("button", { name: "Apply (3)" }).click();
  await expect(page.getByText("This changed in the meantime.")).toBeVisible();
  expect(sent.join("")).toContain("delete_transactions");
});
