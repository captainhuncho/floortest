import { expect, holdSound, hydrated, logIn, test } from "./fixtures";
import type { Locator, Page } from "@playwright/test";

/**
 * The full player (dashboard/PlayerExpanded.tsx). One modal for every player bar. From 1024px a centred card over the
 * dimmed page: the wave, previous, play and next, and Up next beside them. On phones and tablets the whole window: a
 * waiting track has ten seconds back and forward with Not for me and Keep; any other has previous and next.
 */
const player = (page: Page) => page.locator("dialog[data-player-expanded]");
const playbackNames = (page: Page) =>
  player(page)
    .getByRole("group", { name: "Playback", exact: true })
    .getByRole("button")
    .evaluateAll((els) => els.map((el) => el.getAttribute("aria-label")!.replace(/^(Play|Pause) .*/, "Play or pause")));

/** The player's size on screen, whether it sits in the middle and inside the window, and its corners. */
const box = (full: Locator) =>
  full.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { width: Math.round(r.width), height: Math.round(r.height), centred: Math.abs(r.left - (window.innerWidth - r.right)) <= 1, inside: r.top >= 0 && r.bottom <= window.innerHeight, radius: getComputedStyle(el).borderRadius };
  });

async function playFirst(page: Page) {
  const play = page.locator('a[aria-label^="Play "], button[aria-label^="Play "]').locator("visible=true").first();
  await hydrated(play);
  await play.click();
}

test("laptop: the bar opens the player as a card with the wave and Up next beside it; Up next plays a row; Escape gives focus back", async ({ page }) => {
  test.setTimeout(180_000);
  await holdSound(page);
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
  // A card, not the window: 70% of its width and 80% of its height, centred, with its own corners. Read once it has scaled in.
  await expect.poll(() => box(full)).toEqual({ width: 896, height: 640, centred: true, inside: true, radius: "22px" });
  await expect(full).toHaveAccessibleName(await full.getByRole("heading", { level: 2 }).innerText());
  await expect(full.locator("[data-autofocus]")).toBeFocused();
  const wave = full.getByRole("slider", { name: /^Seek / });
  await expect(wave).toHaveAttribute("aria-valuetext", /^\d+:\d\d of \d+:\d\d$/);
  expect(Math.round((await wave.boundingBox())!.height)).toBe(150);
  await expect(full.getByRole("slider", { name: "Volume" })).toBeVisible();
  // A waiting track: previous, play and next close together, its two answers, then ten seconds back and forward.
  await expect(full.getByText("Playing from Queue")).toBeVisible();
  expect(await playbackNames(page)).toEqual(["Previous track", "Play or pause", "Next track"]);
  expect((await full.getByRole("group", { name: "Playback", exact: true }).getByRole("button").evaluateAll((els) => els.at(-1)!.getBoundingClientRect().right - els[0].getBoundingClientRect().left))).toBeLessThanOrEqual(200);
  for (const name of ["Not for me", "Keep", "Back 10 seconds", "Forward 10 seconds"]) await expect(full.getByRole("button", { name, exact: true })).toBeVisible();
  // Up next is beside the wave, not under it.
  const upNext = full.getByRole("region", { name: "Up next" });
  expect((await upNext.boundingBox())!.x).toBeGreaterThan((await wave.boundingBox())!.x + (await wave.boundingBox())!.width);
  // Tab stays inside.
  for (let i = 0; i < 14; i++) {
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => !!document.activeElement?.closest("dialog[data-player-expanded]"))).toBe(true);
  }

  // Up next lists what follows; a row plays that track and the list moves on.
  const rows = upNext.getByRole("button", { name: /^Play / });
  const before = await rows.count();
  const next = (await rows.first().getAttribute("aria-label"))!.replace(/^Play /, "");
  await rows.first().click();
  await expect(full.getByRole("heading", { level: 2 })).toHaveText(next);
  await expect(rows).toHaveCount(before - 1);

  await page.keyboard.press("Escape");
  await expect(full).toBeHidden();
  await expect(opener).toBeFocused();
});

test("the card fits every laptop window with nothing cut off; under 1024px the player is the whole window", async ({ page }) => {
  test.setTimeout(180_000);
  await holdSound(page);
  await logIn(page, "demo@floortest.test");
  const full = player(page);
  for (const { size, card } of [
    { size: { width: 1024, height: 768 }, card: { width: 717, height: 614 } },
    { size: { width: 1366, height: 600 }, card: { width: 956, height: 568 } },
    { size: { width: 1280, height: 500 }, card: { width: 896, height: 468 } },
    { size: { width: 1920, height: 1080 }, card: { width: 1200, height: 864 } },
    { size: { width: 2560, height: 1440 }, card: { width: 1200, height: 1000 } },
  ]) {
    await page.setViewportSize(size);
    await page.goto("/dashboard/review");
    await playFirst(page);
    await page.locator("[data-open-player]").locator("visible=true").click();
    await expect.poll(() => box(full)).toEqual({ ...card, centred: true, inside: true, radius: "22px" });
    // Every control on the left is on the card without scrolling, and none is under 44px.
    const cut = () =>
      full.locator("[data-player-main]").evaluate((el) => {
        const area = el.getBoundingClientRect();
        return [...el.querySelectorAll('button, a, input, [role="slider"]')]
          .map((c) => ({ name: c.getAttribute("aria-label") ?? c.textContent, r: c.getBoundingClientRect() }))
          .filter(({ r }) => r.top < area.top - 1 || r.bottom > area.bottom + 1 || r.left < area.left - 1 || r.right > area.right + 1 || r.width < 43.5 || r.height < 43.5)
          .map(({ name }) => name);
      });
    await expect.poll(cut).toEqual([]);
  }
  for (const size of [{ width: 1023, height: 768 }, { width: 768, height: 1024 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(size);
    await expect.poll(() => box(full)).toEqual({ ...size, centred: true, inside: true, radius: "0px" });
    await expect(full.getByRole("slider", { name: "Position" })).toBeVisible();
    await expect(full.getByRole("slider", { name: /^Seek / })).toHaveCount(0);
  }
});

test("laptop: Not for me and Keep work from the card, each with Undo, and messages stay clear of Close and the answers", async ({ page }) => {
  test.setTimeout(180_000);
  await holdSound(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await logIn(page, "demo@floortest.test");
  await page.goto("/dashboard/review");
  await playFirst(page);
  await page.locator("[data-open-player]").locator("visible=true").click();
  const full = player(page);
  await expect(full.getByText("Playing from Queue")).toBeVisible();
  const said = (text: string) => full.locator("[data-toast]").filter({ hasText: text });
  // Undo is saved before the next step, so the next spec finds the track waiting.
  const undo = async (text: string) => {
    const saved = page.waitForResponse((res) => res.request().method() === "POST" && new URL(res.url()).pathname === "/dashboard/review");
    await said(text).getByRole("button", { name: "Undo" }).click();
    expect((await saved).ok()).toBe(true);
  };

  await full.getByRole("button", { name: "Not for me", exact: true }).click();
  await expect(full.getByText("Playing from Not for me")).toBeVisible();
  // Answered: its page in place of the two answers.
  await expect(full.getByRole("link", { name: "Open track", exact: true })).toBeVisible();
  await expect(said("Not for me: ")).toBeVisible();
  const message = (await said("Not for me: ").boundingBox())!;
  const shut = (await full.getByRole("button", { name: "Close player" }).boundingBox())!;
  const link = (await full.getByRole("link", { name: "Open track", exact: true }).boundingBox())!;
  expect(message.y).toBeGreaterThanOrEqual(shut.y + shut.height);
  expect(message.y + message.height).toBeLessThanOrEqual(link.y);
  await undo("Not for me: ");
  await expect(full.getByText("Playing from Queue")).toBeVisible();

  await full.getByRole("button", { name: "Keep", exact: true }).click();
  await expect(full.getByText("Playing from Kept")).toBeVisible();
  await expect(full.locator("[data-heart]")).toHaveAttribute("aria-pressed", "true");
  await expect(said("added to Prepare for set")).toBeVisible();
  await undo("added to Prepare for set");
  await expect(full.getByText("Playing from Queue")).toBeVisible();
  await full.getByRole("button", { name: "Close player" }).click();
  await expect(full).toBeHidden();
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

  // Up next is a pop-up here.
  await full.getByRole("button", { name: "Up next" }).click();
  const list = page.getByRole("dialog", { name: "Up next" });
  await expect(list).toBeVisible();
  await list.getByRole("button", { name: "Close" }).click();
  await expect(list).toBeHidden();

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
  // The track picked there is the one that plays: its name is the player's title now, and it wasn't before.
  const next = full.getByRole("region", { name: "Up next" }).getByRole("button", { name: /^Play / }).first();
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
