import { test, expect, type Page } from "@playwright/test";
import { stubSupabase } from "./support/stub";
import { CATEGORIES, DEFAULT_FIXTURES } from "./support/fixtures";

/** Renaming a category under Settings → Envelopes. */

const RESERVED = "Reconciliation adjustment";

async function openSettings(page: Page) {
  const calls = await stubSupabase(page, {
    ...DEFAULT_FIXTURES,
    live: ["categories"],
    tables: {
      ...DEFAULT_FIXTURES.tables,
      categories: [
        ...CATEGORIES,
        { ...CATEGORIES[2], id: "c-reconcile", name: RESERVED, group_id: null, sort_order: 3 },
      ],
    },
  });
  await page.goto("/settings#envelopes", { waitUntil: "networkidle" });
  return () => calls.writes.filter((w) => w.table === "categories");
}

for (const [device, viewport] of [
  ["desktop", { width: 1440, height: 900 }],
  ["phone", { width: 390, height: 844 }],
] as const) {
  test(`renames a category on ${device}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const writes = await openSettings(page);

    await page.getByRole("button", { name: "Rename Lebensmittel" }).click();
    const name = page.getByRole("dialog").getByLabel("Name");
    await expect(name).toHaveValue("Lebensmittel");
    await name.fill("  Essen  ");
    await name.press("Enter");

    await expect(page.getByRole("dialog")).toBeHidden();
    await expect(page.getByRole("button", { name: "Rename Essen" })).toBeVisible();
    expect(writes()).toEqual([{ table: "categories", method: "PATCH", body: { name: "Essen" } }]);
  });
}

test("refuses an empty name and the name reconcile relies on", async ({ page }) => {
  const writes = await openSettings(page);

  await page.getByRole("button", { name: "Rename Miete" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name").fill("   ");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Name required")).toBeVisible();
  await dialog.getByLabel("Name").fill(RESERVED);
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText(/is reserved for reconciliation/)).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel" }).click();

  await page.getByRole("button", { name: `Rename ${RESERVED}` }).click();
  await expect(dialog.getByLabel("Name")).toBeDisabled();
  await expect(dialog.getByRole("button", { name: "Save" })).toBeDisabled();
  expect(writes()).toEqual([]);
});
