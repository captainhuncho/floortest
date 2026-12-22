import { expect, logIn, test } from "./fixtures";

test("People in Contacts can be sorted from a menu, and the search and filter stay", async ({ page }) => {
  await logIn(page, "demo@floortest.test");
  await page.goto("/dashboard/contacts");
  await expect(page.getByText("Newest track first")).toBeVisible();
  const button = page.getByRole("button", { name: /^Sorted by / });
  await expect(button).toHaveText("Sorted by Recent");
  expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);

  // By keyboard: the menu opens on the first order and arrows move through it.
  await button.focus();
  await page.keyboard.press("Enter");
  const menu = page.getByRole("menu", { name: "Sort people" });
  await expect(menu.getByRole("menuitemradio")).toHaveText(["Recent", "Most kept", "A–Z"]);
  await expect(menu.getByRole("menuitemradio", { name: "Recent" })).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/sort=name/);
  await expect(button).toHaveText("Sorted by A–Z");
  await expect(button).toBeFocused();
  await expect(page.getByText("Newest track first")).toHaveCount(0);

  await page.goto("/dashboard/contacts?show=all&q=a&sort=name");
  await button.click();
  await menu.getByRole("menuitemradio", { name: "Most kept" }).click();
  await expect(page).toHaveURL(/sort=kept/);
  await expect(page).toHaveURL(/show=all/);
  await expect(page).toHaveURL(/q=a/);
  await button.click();
  await menu.getByRole("menuitemradio", { name: "Recent" }).click();
  await expect(page).not.toHaveURL(/sort=/);
  await expect(button).toHaveText("Sorted by Recent");

  await page.goto("/dashboard/contacts?tab=messages");
  await expect(button).toHaveCount(0);
});
