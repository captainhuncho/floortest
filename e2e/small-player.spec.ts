import type { Page } from "@playwright/test";
import { audioAnswers, expect, holdSound, hydrated, logIn, noBadge, test } from "./fixtures";

/**
 * The small player (dashboard/PlayerBars.tsx SmallBar), which behaves like the iPhone app's: a tap or a swipe up opens
 * the full player, and it says when a track is loading, over, out of reach or gone.
 */
const PHONE = { width: 390, height: 844 };
const full = (page: Page) => page.locator("dialog[data-player-expanded]");
const mini = (page: Page) => page.locator("[data-mini-player]");
const opener = (page: Page) => mini(page).locator("[data-small-open]");
const button = (page: Page) => mini(page).locator("[data-small-play]");
const soundAt = (page: Page) => page.evaluate(() => (window as unknown as { sound: HTMLAudioElement }).sound.currentTime);

async function playOne(page: Page, which: "first" | "last" = "first") {
  await page.goto("/dashboard/review?view=list");
  const all = page.locator('a[aria-label^="Play "], button[aria-label^="Play "]').locator("visible=true");
  await hydrated(all.first());
  await all[which]().click();
  await expect(page.locator("[data-small-bar]").locator("visible=true")).toBeVisible();
}

for (const { name, size } of [
  { name: "phone", size: PHONE },
  { name: "phone on its side", size: { width: 844, height: 390 } },
  { name: "small tablet", size: { width: 744, height: 1133 } },
])
  test.describe(`with a finger, ${name}`, () => {
    test.use({ hasTouch: true, viewport: size });

    test("a swipe up opens the full player and does nothing else; down, sideways, from the play button or a page scroll across it doesn't open it", async ({ page }) => {
      test.setTimeout(180_000);
      await noBadge(page);
      await holdSound(page);
      await logIn(page, "demo@floortest.test");
      await playOne(page);
      const small = page.locator("[data-small-bar]").locator("visible=true");
      const play = small.locator("[data-small-play]");
      const playing = () => expect(play).toHaveAttribute("aria-label", /^Pause /);
      await playing();
      await page.evaluate(() => {
        const w = window as unknown as { refreshes: number };
        w.refreshes = 0;
        window.addEventListener("ft:refresh", () => w.refreshes++);
      });
      const refreshes = () => page.evaluate(() => (window as unknown as { refreshes: number }).refreshes);
      const finger = await page.context().newCDPSession(page);
      const swipe = async (from: { x: number; y: number }, dx: number, dy: number) => {
        const at = (n: number) => [{ x: from.x + (dx * n) / 6, y: from.y + (dy * n) / 6 }];
        await finger.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: at(0) });
        for (let n = 1; n <= 6; n++) await finger.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: at(n) });
        await finger.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
        // Long enough for a click the browser sends after it.
        await page.waitForTimeout(400);
      };
      // Read once the bar has finished rising.
      let last = -1;
      await expect.poll(async () => { const y = (await small.boundingBox())!.y; const same = y === last; last = y; return same; }).toBe(true);
      const bar = (await small.boundingBox())!;
      const title = { x: bar.x + 120, y: bar.y + bar.height / 2 };
      const button = { x: bar.x + bar.width - 38, y: title.y };
      // The page scrolls in the window, and from 768px in its own column.
      const scrolled = () => page.evaluate(() => window.scrollY + (document.getElementById("main")?.scrollTop ?? 0));
      const before = await scrolled();

      for (const [from, dx, dy] of [[title, 0, 60], [title, 90, 0], [title, 60, -40], [title, 0, -18], [button, 0, -90]] as const) {
        await swipe(from, dx, dy);
        await expect(full(page)).toBeHidden();
        await playing();
      }
      expect(await scrolled(), "the page stays still under a finger on the bar").toBe(before);

      await swipe(title, 8, -60);
      await expect(full(page)).toBeVisible();
      await playing();
      await full(page).getByRole("button", { name: "Close player" }).click();
      await expect(full(page)).toBeHidden();
      await expect(small.locator("[data-small-open]")).toBeFocused();
      expect(await scrolled(), "nor does the swipe that opens it move the page").toBe(before);
      expect(await refreshes(), "and none of them refreshes it").toBe(0);

      // A page scroll that starts above the bar and passes over it.
      await swipe({ x: title.x, y: bar.y - 200 }, 0, 230);
      await expect(full(page)).toBeHidden();
      // A plain tap still opens it, anywhere but on the play button.
      await page.touchscreen.tap(bar.x + 8, title.y);
      await expect(full(page)).toBeVisible();
    });
  });

test("the look: a capsule with a 40px cover, a line in the text colour inside the round ends, and no circle round play", async ({ page }) => {
  test.setTimeout(180_000);
  await holdSound(page);
  await page.setViewportSize(PHONE);
  await logIn(page, "demo@floortest.test");
  await playOne(page);
  const look = await mini(page).evaluate((el) => {
    const r = el.getBoundingClientRect();
    const line = el.querySelector("[data-player-progress]")!;
    const track = line.parentElement!.getBoundingClientRect();
    const cover = el.querySelector("[data-player-cover]")!.getBoundingClientRect();
    const play = el.querySelector("[data-small-play]")!;
    return {
      tall: r.height >= 58,
      round: parseFloat(getComputedStyle(el).borderTopLeftRadius) >= r.height / 2,
      cover: [Math.round(cover.width), Math.round(cover.height), Math.round(cover.left - r.left)],
      line: Math.round(track.height),
      inside: track.left - r.left >= r.height / 2 && r.right - track.right >= r.height / 2,
      colour: getComputedStyle(line).backgroundColor === getComputedStyle(el).color,
      play: [Math.round(play.getBoundingClientRect().width), Math.round(play.getBoundingClientRect().height)],
      circle: getComputedStyle(play).backgroundColor,
    };
  });
  expect(look).toEqual({ tall: true, round: true, cover: [40, 40, 17], line: 2, inside: true, colour: true, play: [44, 44], circle: "rgba(0, 0, 0, 0)" });

  // With a mouse there is no swipe: a drag up opens nothing.
  const bar = (await mini(page).boundingBox())!;
  await page.mouse.move(bar.x + 120, bar.y + 30);
  await page.mouse.down();
  await page.mouse.move(bar.x + 120, bar.y - 60, { steps: 5 });
  await page.mouse.up();
  await expect(full(page)).toBeHidden();

  // A real click opens it right up to the bar's left and top edges, outside the button's own box.
  for (const [x, y] of [[6, bar.height / 2], [bar.width / 2, 3]]) {
    await page.mouse.click(bar.x + x, bar.y + y, { delay: 50 });
    await expect(full(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(full(page)).toBeHidden();
  }
});

test("high contrast: both keyboard stops have an outline", async ({ page }) => {
  test.setTimeout(180_000);
  await holdSound(page);
  await page.setViewportSize(PHONE);
  await page.emulateMedia({ forcedColors: "active" });
  await logIn(page, "demo@floortest.test");
  await playOne(page);
  await expect(button(page)).toHaveAttribute("aria-label", /^Pause /);
  await page.keyboard.press("Tab");
  await opener(page).focus();
  await expect(mini(page)).toHaveCSS("outline-style", "solid");
  await page.keyboard.press("Tab");
  await expect(button(page)).toBeFocused();
  await expect(button(page)).toHaveCSS("outline-style", "solid");
  await expect(mini(page)).toHaveCSS("outline-style", "none");
});

test("loading can't be pressed, and the last track ends on Replay with its line full", async ({ page }) => {
  test.setTimeout(180_000);
  await holdSound(page);
  await page.setViewportSize(PHONE);
  await logIn(page, "demo@floortest.test");
  const audio = await audioAnswers(page);
  audio.answer = "never";
  await playOne(page, "last");
  await expect(button(page)).toHaveAttribute("aria-label", "Loading");
  await expect(button(page)).toHaveAttribute("aria-disabled", "true");
  await expect(opener(page)).toHaveAccessibleDescription("Loading");
  // Pressed all the same (Playwright won't click what says it is off).
  await button(page).dispatchEvent("click");
  await expect(button(page)).toHaveAttribute("aria-label", "Loading");

  audio.answer = "sound";
  await playOne(page, "last");
  await expect(button(page)).toHaveAttribute("aria-label", /^Pause /);
  await expect(opener(page)).toHaveAccessibleDescription("Playing");
  await page.evaluate(() => {
    const { sound } = window as unknown as { sound: HTMLAudioElement };
    sound.loop = false;
    sound.currentTime = sound.duration - 0.2;
  });
  await expect(button(page)).toHaveAttribute("aria-label", /^Replay /);
  await expect(opener(page)).toHaveAccessibleDescription("Ended");
  await expect(mini(page).locator("[data-player-progress]")).toHaveAttribute("style", /scaleX\(1\)/);
  await button(page).click();
  await expect(button(page)).toHaveAttribute("aria-label", /^Pause /);
});

test("connection lost: Couldn't play, one message, and Try again carries on from the same second", async ({ page }) => {
  test.setTimeout(180_000);
  await holdSound(page);
  await page.setViewportSize(PHONE);
  await logIn(page, "demo@floortest.test");
  const audio = await audioAnswers(page);
  await playOne(page);
  await expect(button(page)).toHaveAttribute("aria-label", /^Pause /);
  const title = opener(page).locator("span.truncate").first();
  const place = async () => { const b = (await title.boundingBox())!; return [Math.round(b.x), Math.round(b.y)]; };

  await page.evaluate(() => {
    const { sound } = window as unknown as { sound: HTMLAudioElement };
    sound.currentTime = 2;
  });
  await expect.poll(() => soundAt(page)).toBeGreaterThanOrEqual(2);
  const before = await place();
  audio.answer = "offline";
  // The next piece of the file fails to arrive: the element's own error, as when a link runs out mid-track.
  const stoppedAt = await page.evaluate(() => {
    const { sound } = window as unknown as { sound: HTMLAudioElement };
    const at = sound.currentTime;
    Object.defineProperty(sound, "error", { value: { code: 2 }, configurable: true });
    sound.dispatchEvent(new Event("error"));
    delete (sound as unknown as { error?: unknown }).error;
    return at;
  });
  await expect(button(page)).toHaveAttribute("aria-label", "Try again");
  await expect(opener(page)).toContainText("Couldn't play");
  await expect(opener(page)).toHaveAccessibleDescription("Couldn't play");
  await expect(mini(page).getByRole("status")).toHaveText("Couldn't play");
  await expect(page.locator("[data-toast]").filter({ hasText: "This track won't play right now" })).toHaveCount(1);
  expect(await place(), "the title stays where it was").toEqual(before);
  // Its place on the line is kept too.
  await expect(mini(page).locator("[data-player-progress]")).not.toHaveAttribute("style", /scaleX\(0\)/);

  audio.answer = "sound";
  // Where the sound is at the moment it starts again. Read any sooner it is 0, as the new file has not arrived; read
  // later, a track that began again from the start could have played past this second.
  await page.evaluate(() => {
    const w = window as unknown as { sound: HTMLAudioElement; startedAt: Promise<number> };
    w.startedAt = new Promise((done) => w.sound.addEventListener("playing", () => done(w.sound.currentTime), { once: true }));
  });
  await button(page).click();
  await expect(button(page)).toHaveAttribute("aria-label", /^Pause /);
  const startedAt = await page.evaluate(() => (window as unknown as { startedAt: Promise<number> }).startedAt);
  expect(startedAt).toBeGreaterThanOrEqual(2);
  expect(Math.abs(startedAt - stoppedAt), "from the second it stopped at").toBeLessThan(1);
  await expect(opener(page)).not.toContainText("Couldn't play");
});

test("a track that is gone: Not available, no button and no word about the connection; another track clears it", async ({ page }) => {
  test.setTimeout(180_000);
  await holdSound(page);
  await page.setViewportSize(PHONE);
  await logIn(page, "demo@floortest.test");
  const audio = await audioAnswers(page);
  audio.answer = "gone";
  await playOne(page);
  await expect(opener(page)).toContainText("Not available");
  await expect(opener(page)).toHaveAccessibleDescription("Not available");
  await expect(button(page)).toHaveCount(0);
  await expect(page.locator("[data-toast]").filter({ hasText: "This track won't play right now" })).toHaveCount(0);

  audio.answer = "sound";
  await page.locator('a[aria-label^="Play "], button[aria-label^="Play "]').locator("visible=true").nth(1).click();
  await expect(button(page)).toHaveAttribute("aria-label", /^Pause /);
  await expect(opener(page)).not.toContainText("Not available");
});

test("keyboard: two stops shown without a ring, Space opens without scrolling, and focus comes back", async ({ page }) => {
  test.setTimeout(180_000);
  await holdSound(page);
  await page.setViewportSize(PHONE);
  await logIn(page, "demo@floortest.test");
  await playOne(page);
  await expect(button(page)).toHaveAttribute("aria-label", /^Pause /);
  await page.keyboard.press("Tab");
  await opener(page).focus();
  const shown = () =>
    mini(page).evaluate((el) => ({ edge: getComputedStyle(el).borderTopColor === getComputedStyle(el).color, ring: getComputedStyle(document.activeElement!).outlineStyle }));
  expect(await shown()).toEqual({ edge: true, ring: "none" });
  await page.keyboard.press("Tab");
  await expect(button(page)).toBeFocused();
  expect(await shown()).toEqual({ edge: false, ring: "none" });
  await expect.poll(() => button(page).evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe("rgba(0, 0, 0, 0)");
  await page.keyboard.press("Shift+Tab");
  const before = await page.evaluate(() => window.scrollY);
  await page.keyboard.press("Space");
  await expect(full(page)).toBeVisible();
  expect(await page.evaluate(() => window.scrollY)).toBe(before);
  await page.keyboard.press("Escape");
  await expect(full(page)).toBeHidden();
  await expect(opener(page)).toBeFocused();
});

test("from 768px a window under 500px high keeps the small bar, a higher one has the wide bar; the wheel over either scrolls the page", async ({ page }) => {
  test.setTimeout(180_000);
  await holdSound(page);
  await page.setViewportSize({ width: 834, height: 499 });
  await logIn(page, "demo@floortest.test");
  await page.goto("/dashboard/review?view=list");
  const play = page.locator('a[aria-label^="Play "], button[aria-label^="Play "]').locator("visible=true").first();
  await hydrated(play);
  await play.click();
  const bar = page.locator("[data-player-bar]");
  const column = page.locator("#main");
  const wheelScrolls = async () => {
    expect(await column.evaluate((el) => el.scrollHeight > el.clientHeight), "there is something to scroll").toBe(true);
    await column.evaluate((el) => el.scrollTo(0, 0));
    await bar.hover({ position: { x: 150, y: 30 } });
    await page.mouse.wheel(0, 120);
    await expect.poll(() => column.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  };
  await expect(bar.locator("[data-small-bar]")).toBeVisible();
  await wheelScrolls();

  await page.setViewportSize({ width: 834, height: 500 });
  await expect(bar.locator("[data-full-bar]")).toBeVisible();
  await expect(bar.locator("[data-small-bar]")).toHaveCount(0);
  await expect(bar).toHaveCSS("border-top-left-radius", "14px");
  await wheelScrolls();
});
