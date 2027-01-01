import { test, expect } from "@playwright/test";
import { stubSupabase } from "./support/stub";
import { DEFAULT_FIXTURES } from "./support/fixtures";
import { stubServerFns } from "./support/serverFn";

/** A new token can only read unless the user chooses more, and the list says what each may do. */

const TOKENS = [
  {
    id: "t1",
    name: "FinReader",
    access: "full",
    expires_at: null,
    last_used_at: "2026-12-30T10:00:00Z",
    revoked_at: null,
    created_at: "2026-09-01T10:00:00Z",
  },
  {
    id: "t2",
    name: "Claude Code",
    access: "read",
    expires_at: "2026-01-31T10:00:00Z",
    last_used_at: null,
    revoked_at: null,
    created_at: "2026-01-01T10:00:00Z",
  },
];

test("creates a token with the chosen access and lifetime", async ({ page }) => {
  const sent: string[] = [];
  await stubSupabase(page, DEFAULT_FIXTURES);
  await stubServerFns(page, {
    listApiTokens: () => ({ tokens: TOKENS }),
    createApiToken: (body) => {
      sent.push(body);
      return { id: "t3", name: "OpenCode", raw_token: "cfjm_example" };
    },
  });
  await page.goto("/settings#api-tokens", { waitUntil: "networkidle" });

  await expect(page.getByText(/^Everything · last used/)).toBeVisible();
  await expect(page.getByText("expired", { exact: true })).toBeVisible();

  const access = page.getByRole("combobox", { name: "May" });
  await expect(access).toHaveText("Read");
  await page.locator("#token-name").fill("OpenCode");
  await access.click();
  await page.getByRole("option", { name: "Read and book" }).click();
  await expect(page.getByText(/Can also book directly/)).toBeVisible();
  await page.getByRole("combobox", { name: "Valid for" }).click();
  await page.getByRole("option", { name: "30 days" }).click();
  await page.getByRole("button", { name: "Create", exact: true }).click();

  await expect(page.getByText("cfjm_example")).toBeVisible();
  expect(sent[0]).toContain("book");
  expect(sent[0]).toContain("30");
  if (process.env.SHOT) {
    await page.locator("#token-name").scrollIntoViewIfNeeded();
    await page.screenshot({ path: process.env.SHOT });
  }
});
