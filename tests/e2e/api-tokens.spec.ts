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

  await expect(page.getByRole("combobox", { name: "What FinReader may do" })).toHaveText(
    "Everything",
  );
  await expect(page.getByText("expired", { exact: true })).toBeVisible();

  const access = page.getByRole("combobox", { name: "May", exact: true });
  await expect(access).toHaveText("Read");
  await page.locator("#token-name").fill("OpenCode");
  await access.click();
  // Each level says what it adds while the list is open.
  await expect(page.getByRole("option", { name: "Everything" })).toHaveAccessibleDescription(
    /delete for good/,
  );
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  await page.getByRole("option", { name: "Read and book" }).click();
  await expect(access).toHaveText("Read and book");
  await expect(page.getByText(/Also: book directly/)).toBeVisible();
  await page.getByRole("combobox", { name: "Valid for" }).click();
  await page.getByRole("option", { name: "30 days" }).click();
  await page.getByRole("button", { name: "Create", exact: true }).click();

  await expect(page.getByText("cfjm_example")).toBeVisible();
  expect(sent[0]).toContain("book");
  expect(sent[0]).toContain("30");
});

test("changes what an existing token may do, and asks before allowing more", async ({ page }) => {
  const sent: string[] = [];
  const tokens = [{ ...TOKENS[1], access: "propose", expires_at: null }, TOKENS[1]];
  await stubSupabase(page, DEFAULT_FIXTURES);
  await stubServerFns(page, {
    listApiTokens: () => ({ tokens: [tokens[0], { ...tokens[1], id: "t9", name: "Old" }] }),
    setApiTokenAccess: (body) => {
      sent.push(body);
      tokens[0].access = body.includes('"book"') ? "book" : "read";
      return { ok: true };
    },
  });
  await page.goto("/settings#api-tokens", { waitUntil: "networkidle" });
  const access = page.getByRole("combobox", { name: "What Claude Code may do" });
  await expect(access).toHaveText("Read and propose");
  // An expired token has nothing left to change.
  await expect(page.getByRole("combobox", { name: "What Old may do" })).toHaveCount(0);

  const answers = [false, true];
  const asked: string[] = [];
  page.on("dialog", (d) => {
    asked.push(d.message());
    return answers.shift() ? d.accept() : d.dismiss();
  });
  const choose = async (name: string) => {
    await access.click();
    await page.getByRole("option", { name, exact: true }).click();
  };
  await choose("Read and book");
  expect(sent).toHaveLength(0);
  await choose("Read and book");
  await expect(access).toHaveText("Read and book");
  expect(asked[1]).toContain("create recurring rules");

  await choose("Read");
  await expect(access).toHaveText("Read");
  expect(asked).toHaveLength(2);
  expect(sent).toHaveLength(2);
});
