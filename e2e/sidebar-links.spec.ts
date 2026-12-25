import { expect, logIn, test } from "./fixtures";

test("More moves from the phone Floor to the tablet drawer and desktop sidebar", async ({ page }) => {
  await logIn(page, "demo@floortest.test");
  await page.goto("/dashboard/floor");
  const labels = ["Contacts", "Activity", "Analytics", "How it works"];
  const card = page.locator("#main").getByRole("navigation", { name: "More" });
  const sidebar = page.locator("#desk-menu").getByRole("navigation", { name: "More" });
  const menu = page.locator('button[aria-controls="desk-menu"]');
  for (const width of [390, 599, 600, 834, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    if (width < 600) {
      await expect(card.getByRole("link")).toHaveText(labels);
      await expect(menu).toBeHidden();
      await expect(sidebar).toBeHidden();
      continue;
    }
    await expect(card).toBeHidden();
    if (width < 1024) {
      await menu.click();
      await expect(menu).toHaveAttribute("aria-expanded", "true");
    }
    await expect(sidebar.getByRole("link")).toHaveText(labels);
    await expect(sidebar).toBeVisible();
    if (width < 1024) {
      await page.keyboard.press("Escape");
      await expect(sidebar).toBeHidden();
    }
  }
  await sidebar.getByRole("link", { name: "Contacts" }).click();
  await expect(page).toHaveURL(/\/dashboard\/contacts$/);
  await expect(sidebar.locator('[aria-current="page"]')).toHaveText("Contacts");
  await page.setViewportSize({ width: 834, height: 1100 });
  await menu.click();
  await sidebar.getByRole("link", { name: "Activity" }).click();
  await expect(page).toHaveURL(/\/dashboard\/activity$/);
  await expect(sidebar).toBeHidden();
});
