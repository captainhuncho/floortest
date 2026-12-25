import { expect, holdSound, hydrated, logIn, test } from "./fixtures";
import type { Page } from "@playwright/test";

/**
 * The full player (new design, 19 Dec; dashboard/PlayerExpanded.tsx): the whole window on every size. One modal for
 * every player bar. A waiting track has ten seconds back and forward with Not for me and Keep; any other has previous
 * and next.
 */
const player = (page: Page) => page.locator("dialog[data-player-expanded]");
const playbackNames = (page: Page) =>
  player(page)
    .getByRole("group", { name: "Playback", exact: true })
    .getByRole("button")
    .evaluateAll((els) => els.map((el) => el.getAttribute("aria-label")!.replace(/^(Play|Pause) .*/, "Play or pause")));

async function playFirst(page: Page) {
  const play = page.locator('a[aria-label^="Play "], button[aria-label^="Play "]').locator("visible=true").first();
  await hydrated(play);
  await play.click();
}

test("laptop: the bar opens the full player; Up next plays a row; Escape gives focus back", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await logIn(page, "demo@floortest.test");
  await page.goto("/dashboard/review");
  // Nothing playing: no bar, so no way in.
  await expect(page.locator("[data-player-bar]")).toHaveCount(0);
  await playFirst(page);
  const opener = page.locator("[data-player-bar] [data-open-player]").locator("visible=true");
  await opener.click();
  const full = player(page);
  await expect(full).toBeVisible();
  await expect
    .poll(() => full.evaluate((el) => { const r = el.getBoundingClientRect(); return [r.left, r.top, Math.round(r.width), Math.round(r.height)]; }))
    .toEqual([0, 0, 1280, 800]);
  await expect(full).toHaveAccessibleName(await full.getByRole("heading", { level: 2 }).innerText());
  await expect(full.locator("[data-autofocus]")).toBeFocused();
  await expect(full.getByRole("slider", { name: "Position" })).toHaveAttribute("aria-valuetext", /^\d+:\d\d of \d+:\d\d$/);
  await expect(full.getByRole("slider", { name: "Volume" })).toBeVisible();
  // Tab stays inside.
  for (let i = 0; i < 14; i++) {
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => !!document.activeElement?.closest("dialog[data-player-expanded]"))).toBe(true);
  }

  // Up next lists what follows; a row plays that track and closes the list.
  await full.getByRole("button", { name: "Up next" }).click();
  const list = page.getByRole("dialog", { name: "Up next" });
  const row = list.getByRole("button", { name: /^Play / }).first();
  const next = (await row.getAttribute("aria-label"))!.replace(/^Play /, "");
  await row.click();
  await expect(list).toBeHidden();
  await expect(full.getByRole("heading", { level: 2 })).toHaveText(next);

  await page.keyboard.press("Escape");
  await expect(full).toBeHidden();
  await expect(opener).toBeFocused();
});

test("phone: Not for me and Keep work from the full player, each with Undo", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 375, height: 812 });
  await logIn(page, "demo@floortest.test");
  await page.goto("/dashboard/review");
  await playFirst(page);
  const mini = page.locator("[data-mini-player]");
  await mini.locator("[data-open-player]").click();
  const full = player(page);
  await expect(full.getByText("Playing from Queue")).toBeVisible();
  expect(await playbackNames(page)).toEqual(["Back 10 seconds", "Play or pause", "Forward 10 seconds"]);
  await expect(full.getByRole("slider", { name: "Volume" })).toBeHidden();

  // Every control is a 44px target, and nothing runs off the side.
  const small = () =>
    full.evaluate((el) =>
      [...el.querySelectorAll("button, a")]
        .map((b) => { const r = b.getBoundingClientRect(); return { name: b.getAttribute("aria-label") ?? b.textContent, w: Math.round(r.width), h: Math.round(r.height) }; })
        .filter((c) => c.w > 0 && (c.w < 44 || c.h < 44)),
    );
  await expect.poll(small).toEqual([]);
  expect(await full.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);

  // The cover is the link the server picked (the small copy) or the placeholder, and it is a picture that loaded.
  const cover = full.locator("[data-player-cover]");
  await expect(cover).toHaveAttribute("src", /(\/icons\/mini-art\.svg|^\/api\/(track|collection)-art\/\d+\?v=[^&]+&size=thumb)$/);
  await expect.poll(() => cover.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBe(true);
  await expect(full.locator("[data-open-track]")).toHaveAttribute("href", /\/dashboard\/review\?.*t=\d+/);

  // Messages are drawn inside the open player, so Undo can be pressed (the page behind a modal is inert).
  await full.getByRole("button", { name: "Not for me", exact: true }).click();
  await expect(full.getByText("Playing from Not for me")).toBeVisible();
  await full.locator("[data-toast]").filter({ hasText: "Not for me: " }).getByRole("button", { name: "Undo" }).click();
  await expect(full.getByText("Playing from Queue")).toBeVisible();

  // Kept: previous and next in place of the ten seconds, and the heart takes it out again, so the next spec finds it waiting.
  await full.getByRole("button", { name: "Keep", exact: true }).click();
  await expect(full.getByText("Playing from Kept")).toBeVisible();
  expect(await playbackNames(page)).toEqual(["Previous track", "Play or pause", "Next track"]);
  const heart = full.locator("[data-heart]");
  await expect(heart).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText(/added to Prepare for set/)).toBeVisible();
  await heart.click();
  await expect(full.getByText("Playing from Queue")).toBeVisible();
  // Said only once it is saved.
  await expect(full.locator("[data-toast]").filter({ hasText: "is back in Needs review" })).toBeVisible();
  await full.getByRole("button", { name: "Close player" }).click();
  await expect(full).toBeHidden();
  await expect(mini.locator("[data-open-player]")).toBeFocused();
});

test("started from a callout, the full player names the callout, whatever each track's answer", async ({ page }) => {
  await holdSound(page);
  await logIn(page, "demo@floortest.test");
  await page.goto("/dashboard/collections/2");
  const name = (await page.getByRole("heading", { level: 1 }).innerText()).trim();
  const play = page.getByRole("button", { name: `Play ${name}`, exact: true });
  await hydrated(play);
  await play.click();
  await page.locator("[data-open-player]").locator("visible=true").click();
  const full = player(page);
  await expect(full.getByText(`Playing from ${name}`)).toBeVisible();
  await full.getByRole("button", { name: "Up next" }).click();
  // The track picked there is the one that plays: its name is the player's title now, and it wasn't before.
  const next = page.getByRole("dialog", { name: "Up next" }).getByRole("button", { name: /^Play / }).first();
  const picked = ((await next.getAttribute("aria-label")) ?? "").replace(/^Play /, "");
  const title = full.getByRole("heading", { level: 2 });
  await expect(title).not.toHaveText(picked);
  await next.click();
  await expect(title).toHaveText(picked);
  await expect(full.getByText(`Playing from ${name}`)).toBeVisible();
  await expect(full.locator("[data-open-track]")).toContainText(` · ${name}`);

  // Started from the Queue, the top line stays the Queue's own, and the callout is still named after the artist.
  await page.goto("/dashboard/review?view=queue&s=all&c=2");
  await playFirst(page);
  await page.locator("[data-open-player]").locator("visible=true").click();
  await expect(full.locator("[data-open-track]")).toContainText(` · ${name}`);
  await expect(full.getByText(`Playing from ${name}`)).toHaveCount(0);
});
