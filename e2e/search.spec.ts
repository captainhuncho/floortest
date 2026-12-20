import { expect, hydrated, logIn, test } from "./fixtures";

/** Search (new design, 19 Dec): its own page, opened from the top row or ⌘K, over the desk's own tracks and contacts. */
test("search opens from the top row and from the keyboard, filters, and says when nothing matches", async ({ page }) => {
  test.setTimeout(180_000);
  await logIn(page, "demo@floortest.test");
  await page.goto("/dashboard/floor");
  await page.getByRole("link", { name: "Search", exact: true }).click();
  await page.waitForURL(/\/dashboard\/search$/);
  const field = page.getByRole("textbox", { name: "Search tracks and contacts" });
  await expect(field).toBeFocused();
  await expect(page.getByRole("button", { name: "Tracks" })).toHaveAttribute("aria-pressed", "false");

  await field.fill("zzqqxxyy");
  await expect(page.getByText(/^No results for “zzqqxxyy”\./)).toBeVisible();
  // Typed text is shown as text.
  await field.fill("<img src=x onerror=alert(1)>");
  await expect(page.getByText("No results for “<img src=x onerror=alert(1)>”.", { exact: false })).toBeVisible();
  await page.getByRole("button", { name: "Clear" }).click();
  await expect(field).toHaveValue("");
  await expect(field).toBeFocused();

  await page.goto("/dashboard/floor");
  await hydrated(page.getByRole("button", { name: /^Notifications/ }));
  await page.locator("body").click({ position: { x: 1, y: 1 } });
  await page.keyboard.press("ControlOrMeta+k");
  await page.waitForURL(/\/dashboard\/search$/);
});
