import { expect, hydrated, logIn, test } from "./fixtures";
import { opsLogIn } from "./ops-login";

/**
 * The player and the menu (new design, 19 Dec). Phones: the small player sits over the tabs (BottomPair.tsx). Laptops:
 * one bar inside the page column, never across the menu, and the full one on the Queue (PlayerBars.tsx).
 */
test("phone: five tabs sit alone, the small player joins them, and typing hides both", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 375, height: 812 });
  await logIn(page, "demo@floortest.test");
  await page.goto("/dashboard/review?view=list");
  const pair = page.locator("[data-bottom-pair]");
  const menu = pair.getByRole("navigation", { name: "Main" });
  const mini = pair.getByRole("region", { name: "Now playing" });
  await expect(menu).toBeVisible();
  await expect(mini).toHaveCount(0);
  await expect(menu.getByRole("link")).toHaveCount(5);
  await expect(menu.getByRole("link", { name: /^Queue/ })).toHaveAttribute("aria-current", "page");
  // Flat along the bottom edge, every tab at least 44px each way.
  const tabs = await menu.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const small = [...el.querySelectorAll("a")].map((a) => a.getBoundingClientRect()).filter((b) => b.width < 44 || b.height < 44).length;
    return { left: r.left, width: r.width, bottom: Math.round(innerHeight - r.bottom), small };
  });
  expect(tabs).toEqual({ left: 0, width: 375, bottom: 0, small: 0 });

  const play = page.locator('a[aria-label^="Play "], button[aria-label^="Play "]').locator("visible=true").first();
  await hydrated(play);
  await play.click();
  await expect(mini).toBeVisible();
  // 8px over the tabs, 12px from each side, first in reading order. Read once it has finished rising.
  await expect
    .poll(() =>
      pair.evaluate((el) => {
        const [a, b] = [el.querySelector("[data-mini-player]")!, el.querySelector("[data-tabbar]")!];
        const [ra, rb] = [a.getBoundingClientRect(), b.getBoundingClientRect()];
        return { gap: Math.round(rb.top - ra.bottom), left: Math.round(ra.left), playerFirst: !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) };
      }),
    )
    .toEqual({ gap: 8, left: 12, playerFirst: true });
  for (const control of [mini.locator("[data-open-player]"), mini.getByRole("button", { name: /^(Play|Pause) / })]) expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44);

  // A text field in use: the pair steps aside, and comes back after.
  const search = page.getByPlaceholder(/Search/).filter({ visible: true });
  await search.focus();
  await expect(search).toBeFocused();
  await expect(pair).toBeHidden();
  await search.blur();
  await expect(pair).toBeVisible();
});

test("laptop: the Queue has the full bar, other pages the small one, always clear of the menu", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await logIn(page, "demo@floortest.test");
  await page.goto("/dashboard/review");
  const play = page.locator('a[aria-label^="Play "], button[aria-label^="Play "]').locator("visible=true").first();
  await hydrated(play);
  await play.click();
  const bar = page.locator("[data-player-bar]");
  await expect(bar).toBeVisible();
  // The bar rises in over 220ms, so its place is read until it has settled.
  const place = () =>
    bar.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const menu = document.querySelector("#desk-menu")!.getBoundingClientRect();
      const column = document.querySelector("#main")!.getBoundingClientRect();
      return { clearOfMenu: r.left >= menu.right + 20, centred: Math.abs((r.left + r.right) / 2 - (column.left + column.right) / 2) <= 8, fromBottom: Math.round(innerHeight - r.bottom) };
    });
  await expect.poll(place).toEqual({ clearOfMenu: true, centred: true, fromBottom: 16 });
  await expect(bar.getByRole("button", { name: "Next track" })).toBeVisible();
  await expect(bar.getByRole("button", { name: "Previous track" })).toBeVisible();
  await expect(bar.getByRole("slider", { name: /^Seek / })).toBeVisible();
  // The volume slides out, but the keyboard and screen readers always reach it.
  const slider = bar.getByRole("slider", { name: "Volume" });
  await expect(slider).toBeVisible();
  await slider.focus();
  await page.keyboard.press("ArrowLeft");
  await expect(slider).toHaveAttribute("aria-valuetext", /^\d+%$/);

  await page.getByRole("navigation", { name: "Main" }).filter({ visible: true }).getByRole("link", { name: "Floor" }).click();
  await page.waitForURL(/\/dashboard\/floor/);
  await expect(bar.getByRole("button", { name: /^(Play|Pause) / })).toBeVisible();
  await expect(bar.getByRole("button", { name: "Next track" })).toHaveCount(0);
  await expect.poll(() => bar.evaluate((el) => Math.round(el.getBoundingClientRect().width))).toBe(720);
});

/** The tabs follow the menu's rule for Send: a team member on the team's desk isn't offered it. */
test("phone: a member on a team desk has no Send tab", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await logIn(page, "listener@floortest.test");
  await page.goto("/dashboard/settings");
  await page.getByRole("button", { name: /^Switch desk/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: /Tia Teams/ }).click();
  await expect(page.getByText(/On Tia Teams.s desk as a member/)).toBeVisible();
  await expect(page.locator("[data-tabbar]").getByRole("link")).toHaveText([/^Floor/, /^Collections/, /^Queue/, /^Prepare/]);
});

/** With "Send music between desks" off nobody is offered it; turned back on, it returns. */
test("phone: the Send tab goes while send_music is off", async ({ page, browser }) => {
  test.setTimeout(180_000);
  const ops = await browser.newPage();
  const flip = async (on: boolean) => {
    await ops.goto("/admin/switches");
    const row = ops.getByRole("listitem").filter({ hasText: "Send music between desks" });
    await row.getByRole("button", { name: `${on ? "Turn on" : "Turn off"} Send music between desks` }).click();
    await ops.locator("dialog[open]").getByRole("button", { name: on ? "Turn on" : "Turn off" }).click();
    await expect(row.getByText(on ? "On" : "Off", { exact: true })).toBeVisible();
  };
  await opsLogIn(ops);
  await flip(false);
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await logIn(page, "demo@floortest.test");
    await page.goto("/dashboard/floor");
    await expect(page.locator("[data-tabbar]").getByRole("link")).toHaveText([/^Floor/, /^Collections/, /^Queue/, /^Prepare/]);
  } finally {
    await flip(true);
    await ops.close();
  }
});
