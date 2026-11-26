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
  // The opened row's link is the one way into the Queue on desktop, and that page leads back to the List.
  await row.getByRole("link", { name: /Open full review/ }).click();
  await expect(page).toHaveURL(new RegExp(`view=queue&s=all&t=${id}&full=1$`));
  await expect(hero.first()).toBeVisible();
  await page.waitForTimeout(1000);
  await expect(page).toHaveURL(/full=1$/);
  // The Queue starts at its top, so the way back is on screen and not under the top bar.
  await expect.poll(() => page.locator("#main").evaluate((m) => m.scrollTop)).toBe(0);
  await expect(page.getByRole("link", { name: /Back to the List/ })).toBeInViewport({ ratio: 1 });
  await page.getByRole("link", { name: /Back to the List/ }).click();
  await expect(page).toHaveURL(new RegExp(`view=list&t=${id}$`));
});

test("desktop: the callout head shows the track a row plays, and More shows what the sender added", async ({ page }) => {
  await logIn(page, "demo@floortest.test");
  await page.goto("/dashboard/review?view=list&s=all");
  const head = page.locator("[data-callout]");
  await expect(head).toBeVisible();
  // Rows have no Keep or reply buttons of their own; the row itself plays.
  const row = page.locator("[data-row]").nth(1);
  await expect(row.getByRole("button", { name: /^Keep/ })).toHaveCount(0);
  const play = row.getByRole("button", { name: /^Play / }).locator("visible=true");
  const title = ((await play.getAttribute("aria-label")) ?? "").replace(/^Play /, "").replace(/, .*$/, "");
  await play.click();
  await expect(head.getByRole("heading", { level: 2 })).toHaveText(title);
  await expect(row).toHaveAttribute("aria-current", "true");
  // "Kept" when an earlier test already kept this track.
  await expect(head.getByRole("button", { name: /^(Keep|Kept)$/ })).toBeVisible();
  await expect(head.getByRole("button", { name: "Not for me" })).toBeVisible();
  // The row's own More is a full 44px target with a mouse too.
  const rowMore = await row.getByRole("button", { name: /^More about/ }).locator("visible=true").boundingBox();
  expect(Math.min(rowMore?.width ?? 0, rowMore?.height ?? 0)).toBeGreaterThanOrEqual(44);
  await head.getByRole("button", { name: /^More about/ }).click();
  const more = page.getByRole("dialog", { name: title });
  await expect(more.getByText("Sent by")).toBeVisible();
  await expect(more.getByRole("link", { name: /Full history/ })).toBeVisible();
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
