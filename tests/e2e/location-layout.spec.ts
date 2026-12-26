import { test, expect, type Page } from "@playwright/test";
import { stubSupabase, USER_ID } from "./support/stub";
import { DEFAULT_FIXTURES } from "./support/fixtures";

/**
 * The order of the location card: you search a place, name it, and then check it
 * on the map. The search shares its line with "Expand map".
 */

const pastWithPlace = {
  id: "t-1",
  user_id: USER_ID,
  occurred_on: "2026-08-02",
  description: "Coop Bahnhof",
  amount: 12.4,
  type: "expense",
  category_id: null,
  source_account_id: null,
  latitude: 47.0501,
  longitude: 8.3093,
  location_label: "Coop, Bahnhofstrasse, Luzern",
  location_source: "search",
  location_accuracy_m: null,
  created_at: "2026-08-02T09:00:00Z",
};

async function pickPlace(page: Page) {
  await stubSupabase(page, {
    ...DEFAULT_FIXTURES,
    tables: { ...DEFAULT_FIXTURES.tables, transactions: [pastWithPlace] },
  });
  await page.goto("/add", { waitUntil: "networkidle" });
  const search = page.getByPlaceholder("e.g. Migros Zurich Enge").first();
  if (!(await search.isVisible())) {
    await page.getByRole("button", { name: /^Location/ }).click();
  }
  await search.fill("Coop");
  await page.getByTitle("From your transactions").first().click();
  await expect(page.getByText("Address / label")).toBeVisible();
  return search;
}

for (const [name, width] of [
  ["desktop", 1440],
  ["phone", 390],
] as const) {
  test(`search, then address, then map on ${name}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const search = await pickPlace(page);
    const map = page.locator(".leaflet-container");
    await expect(map).toBeVisible();

    const searchBox = (await search.boundingBox())!;
    const expandBox = (await page.getByRole("button", { name: "Expand map" }).boundingBox())!;
    const addressBox = (await page.getByText("Address / label").boundingBox())!;
    const mapBox = (await map.boundingBox())!;

    const middle = (b: { y: number; height: number }) => b.y + b.height / 2;
    expect(Math.abs(middle(searchBox) - middle(expandBox))).toBeLessThan(4);
    expect(expandBox.x).toBeGreaterThan(searchBox.x + searchBox.width);
    expect(expandBox.x + expandBox.width).toBeLessThanOrEqual(width);
    expect(addressBox.y).toBeGreaterThan(searchBox.y + searchBox.height);
    expect(mapBox.y).toBeGreaterThan(addressBox.y + addressBox.height);
  });
}
