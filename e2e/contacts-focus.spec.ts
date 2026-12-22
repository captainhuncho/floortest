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

for (const theme of ["night", "day"]) {
  test(`Send's To field and Choose a track change the border on focus without rings (${theme})`, async ({ page, baseURL }) => {
    await page.context().addCookies([{ name: "ft_theme", value: theme, url: baseURL! }]);
    await logIn(page, "sender@floortest.test");
    await page.goto("/dashboard/send");
    await expect(page.locator("#theme-root")).toHaveClass(new RegExp(`theme-${theme}`));
    const input = page.getByRole("textbox", { name: "Send to" });
    const field = page.locator("div").filter({ has: input }).last();
    const choose = page.getByRole("button", { name: "Choose a track" });
    const drop = page.locator("div").filter({ has: choose }).last();
    for (const [control, box, open] of [[input, field, null], [choose, drop, "/dashboard/send?to=maxwell"]] as const) {
      if (open) await page.goto(open);
      await expect(control).toBeVisible();
      const idle = await box.evaluate((el) => getComputedStyle(el).borderColor);
      await control.focus();
      await page.keyboard.press("Shift+Tab");
      await page.keyboard.press("Tab");
      await expect(control).toBeFocused();
      await expect(box).not.toHaveCSS("border-color", idle);
      await expect(box).toHaveCSS("outline-style", "none");
      await expect(control).toHaveCSS("outline-style", "none");
    }
  });
}
