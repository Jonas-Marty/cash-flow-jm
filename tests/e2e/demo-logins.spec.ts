import { test, expect, type Page } from "@playwright/test";
import { SUPABASE_HOST } from "./support/stub";
import { stubServerFns } from "./support/serverFn";

/** One-click demo logins: the login page shows what the server offers, on dev only. */
async function openLogin(page: Page, logins: string[]) {
  const seen = { started: [] as string[], verified: [] as string[] };
  await page.route(`https://${SUPABASE_HOST}/**`, async (route) => {
    const req = route.request();
    if (req.url().includes("/auth/v1/verify")) seen.verified.push(req.postData() ?? "");
    return route.fulfill({ status: 401, contentType: "application/json", body: "{}" });
  });
  await stubServerFns(page, {
    listSignInProviders: () => [],
    listDemoLogins: () => logins,
    startDemoLogin: (body) => {
      seen.started.push(body);
      return { tokenHash: "one-time-token" };
    },
  });
  await page.goto("/", { waitUntil: "networkidle" });
  return seen;
}

test("signs in with the token the server hands out, no password asked", async ({ page }) => {
  const seen = await openLogin(page, ["lea@demo.invalid", "admin@demo.invalid"]);
  const box = page.getByTestId("demo-logins");
  await expect(box.getByRole("button")).toHaveCount(2);
  await box.getByRole("button", { name: /^Admin/ }).click();
  await expect.poll(() => seen.verified.length).toBe(1);
  expect(seen.started[0]).toContain("admin@demo.invalid");
  expect(JSON.parse(seen.verified[0])).toMatchObject({
    type: "magiclink",
    token_hash: "one-time-token",
  });
});

test("shows nothing when the server offers no demo users", async ({ page }) => {
  await openLogin(page, []);
  await expect(page.getByRole("button", { name: "Anmelden" }).first()).toBeVisible();
  await expect(page.getByTestId("demo-logins")).toHaveCount(0);
});
