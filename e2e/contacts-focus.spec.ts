import { expect, logIn, test } from "./fixtures";

test("Contacts search changes the border on focus without extra rings", async ({ page }) => {
  await logIn(page, "demo@floortest.test");
  await page.goto("/dashboard/contacts");
  const input = page.getByRole("textbox", { name: "Search contacts" });
  const box = page.locator("label").filter({ has: input });
  const idleBorder = await box.evaluate((el) => getComputedStyle(el).borderColor);
  await input.focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  await expect(input).toBeFocused();
  await expect(box).not.toHaveCSS("border-color", idleBorder);
  await expect(box).toHaveCSS("outline-style", "none");
  await expect(input).toHaveCSS("outline-style", "none");
  await page.keyboard.press("Tab");
  await expect(box).toHaveCSS("border-color", idleBorder);
});
