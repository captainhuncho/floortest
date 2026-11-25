import { expect, logIn, QUEUE_SIZE, test } from "./fixtures";

/**
 * Desktop shows the List only (owner, 25 Nov; review/DesktopList.tsx): from 1024px every Queue address lands on the
 * List, the Queue / List switch is not shown, and a link to one track opens its row. Below 1024px nothing changes.
 */
test("desktop: a Queue address shows the List with no switch, and a track link opens its row", async ({ page }) => {
  await logIn(page, "demo@floortest.test");
  const hero = page.locator("[data-hero-card]");
  const layout = page.getByRole("group", { name: "Layout" });
  const rows = page.locator("[data-row]");

  // Asked for by name, and with the Queue remembered as the layout: still the List.
  await page.context().addCookies([{ name: "ft_submissions_view", value: "queue", url: page.url() }]);
  await page.goto("/dashboard/review?view=queue");
  await expect(page).toHaveURL(/\/dashboard\/review\?view=list$/);
  await expect(rows.first()).toBeVisible();
  await expect(hero).toBeHidden();
  await expect(layout).toBeHidden();
  await page.goto("/dashboard/review");
  await expect(page).toHaveURL(/view=list/);
  await expect(hero).toBeHidden();

  // A link to one track (as search, Floor and notifications write it): its row is current and open, with the cursor
  // left out of the reply box.
  const id = await rows.last().getAttribute("data-row");
  await page.goto(`/dashboard/review?view=queue&s=all&t=${id}`);
  await expect(page).toHaveURL(new RegExp(`view=list&t=${id}$`));
  const row = page.locator(`[data-row="${id}"]`);
  await expect(row).toHaveAttribute("aria-current", "true");
  await expect(row.getByRole("textbox")).toBeVisible();
  await expect(row.getByRole("textbox")).not.toBeFocused();
  await expect(row).toBeInViewport();
  // The opened row has no way back into the parked Queue.
  await expect(row.getByRole("link", { name: /Open full review/ })).toBeHidden();
});

test("below 1024px: the Queue, the List and the switch are as before", async ({ page }) => {
  await page.setViewportSize(QUEUE_SIZE);
  await logIn(page, "demo@floortest.test");
  await page.goto("/dashboard/review?view=queue");
  await expect(page.locator("[data-hero-card]").first()).toBeVisible();
  const layout = page.getByRole("group", { name: "Layout" });
  await expect(layout).toBeVisible();
  await page.waitForTimeout(1000);
  await expect(page).toHaveURL(/view=queue$/);
  await layout.getByRole("button", { name: "List" }).click();
  await expect(page).toHaveURL(/view=list$/);
  await expect(page.getByRole("group", { name: "Layout" })).toBeVisible();
});
