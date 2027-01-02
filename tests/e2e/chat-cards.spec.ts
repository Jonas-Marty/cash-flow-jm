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
