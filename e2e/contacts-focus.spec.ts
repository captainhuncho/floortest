import { expect, logIn, test } from "./fixtures";

test("Contacts search shows one focus ring around the whole field", async ({ page }) => {
  await logIn(page, "demo@floortest.test");
  await page.goto("/dashboard/contacts");
  const input = page.getByRole("textbox", { name: "Search contacts" });
  const box = page.locator("label").filter({ has: input });
  await input.focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  await expect(input).toBeFocused();
  await expect(box).toHaveCSS("outline-style", "solid");
  await expect(box).toHaveCSS("outline-width", "2px");
  await expect(input).toHaveCSS("outline-style", "none");
  await page.keyboard.press("Tab");
  await expect(box).toHaveCSS("outline-style", "none");
});
