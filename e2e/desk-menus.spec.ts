import type { Page } from "@playwright/test";
import { expect, hydrated, logIn, test } from "./fixtures";

/** The one ··· menu on the desk (owner, 20 Dec; dashboard/ActionMenu.tsx), on a callout's page. */
const openFirst = async (page: Page) => {
  await logIn(page, "demo@floortest.test");
  await page.goto("/dashboard/collections/2");
  const more = page.getByRole("list", { name: "Review Queue" }).getByRole("button", { name: /^More for / }).first();
  await hydrated(more);
  const title = ((await more.getAttribute("aria-label")) ?? "").replace(/^More for /, "");
  return { more, title, row: page.locator("[data-row]").first(), menu: page.getByRole("menu", { name: `More for ${title}` }) };
};

test("an answer that can't be saved goes back on the row and says nothing changed", async ({ page }) => {
  const { more, title, row, menu } = await openFirst(page);
  const before = await row.innerText();
  await more.click();
  const answer = menu.getByRole("menuitem", { name: /^(Keep|Not for me)$/ }).first();
  await page.route("**/dashboard/collections/2*", (r) => (r.request().method() === "POST" ? r.abort() : r.continue()));
  await answer.click();
  await expect(page.locator("[data-toast]").filter({ hasText: `Couldn't save that for “${title}”. Nothing changed. Try again.` })).toBeVisible();
  expect(await row.innerText()).toBe(before);
});

test("a half-typed reply stays when Details or Reply is picked again", async ({ page }) => {
  const { more, menu } = await openFirst(page);
  const pick = async (name: RegExp) => {
    await more.click();
    await menu.getByRole("menuitem", { name }).click();
  };
  await pick(/^Reply to /);
  const box = page.locator("[data-row] textarea");
  await expect(box).toBeFocused();
  await box.fill("Half a thought");
  await pick(/^Details$/);
  await expect(box).toHaveValue("Half a thought");
  await pick(/^Reply to /);
  await expect(box).toBeFocused();
  await expect(box).toHaveValue("Half a thought");
});

test("on a laptop, a click on a line inside the menu leaves its keys working", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { more, menu } = await openFirst(page);
  await more.click();
  await menu.getByRole("separator").first().click({ force: true });
  await expect(menu).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await expect(menu.getByRole("menuitem").first()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(more).toBeFocused();
});

test("Files only is a plain link, so the server's reason can show when a callout is too big", async ({ page }) => {
  await logIn(page, "demo@floortest.test");
  await page.goto("/dashboard/collections");
  const more = page.getByRole("button", { name: "More for Villagers callout" });
  await hydrated(more);
  await more.click();
  const files = page.getByRole("menuitem", { name: "Files only" });
  await expect(files).toHaveAttribute("href", /\/api\/export\?files=1/);
  expect(await files.getAttribute("download")).toBeNull();
});
