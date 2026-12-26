import type { Page } from "@playwright/test";
import { audioAnswers, expect, holdSound, hydrated, logIn, noBadge, test } from "./fixtures";

/**
 * The wide player bar (dashboard/PlayerBars.tsx FullBar) on every page of the desk, from 768px in a window at least
 * 500px high. What it does on the Queue is in player-expanded.spec.ts, the small bar in small-player.spec.ts.
 */
const full = (page: Page) => page.locator("dialog[data-player-expanded]");
const bar = (page: Page) => page.locator("[data-full-bar]");
const opener = (page: Page) => bar(page).locator("[data-open-player]");
const play = (page: Page) => bar(page).locator("[data-round-play]");
const wave = (page: Page) => bar(page).locator("[data-bar-wave]");
const times = (page: Page) => bar(page).getByText(/^\d+:\d\d$/).filter({ visible: true });
const sound = (page: Page) => page.evaluate(() => { const { sound: a } = window as unknown as { sound: HTMLAudioElement }; return { at: a.duration ? a.currentTime / a.duration : 0, paused: a.paused, src: a.src }; });

async function playFrom(page: Page, path: string, name: string | RegExp = /^Play /) {
  await page.goto(path);
  const button = page.locator("#main").locator("a, button").and(page.getByLabel(name)).locator("visible=true").first();
  await hydrated(button);
  await button.click();
  await expect(bar(page)).toBeVisible();
}

/** Another page by its link in the menu, so the music goes on. */
async function goOn(page: Page, name: string, url: RegExp) {
  await page.locator("#desk-menu nav").getByRole("link", { name }).first().click();
  await page.waitForURL(url);
}

const middle = async (part: ReturnType<Page["locator"]>) => {
  const r = (await part.boundingBox())!;
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
};

/** The bar rises in over 220ms: read once it has. */
const settled = (page: Page) => page.locator("[data-player-bar]").evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));

test("the same bar on every page and at every size from 768px, inside the page column, while the music goes on", async ({ page }) => {
  test.setTimeout(240_000);
  await holdSound(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await logIn(page, "demo@floortest.test");
  await playFrom(page, "/dashboard/review?view=list");
  await expect(play(page)).toHaveAttribute("aria-label", /^Pause /);
  const { src } = await sound(page);

  const look = () =>
    bar(page).evaluate((el) => {
      const shell = el.closest("[data-player-bar]")!.getBoundingClientRect();
      const column = document.querySelector("#main")!.getBoundingClientRect();
      const parts = [...el.querySelectorAll("button, [data-bar-wave]")].map((c) => c.getBoundingClientRect());
      return {
        inColumn: shell.left >= column.left + 20 && shell.right <= column.right - 20,
        fromBottom: Math.round(innerHeight - shell.bottom),
        inside: parts.every((r) => r.left >= shell.left && r.right <= shell.right),
        small: parts.filter((r) => r.width < 44 || r.height < 44).length,
        sideways: document.documentElement.scrollWidth > innerWidth,
      };
    });
  for (const [name, url] of [["Queue", /\/dashboard\/review/], ["Floor", /\/dashboard\/floor/], ["Prepare", /\/dashboard\/prepare/], ["Contacts", /\/dashboard\/contacts/]] as const) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await goOn(page, name, url);
    // The width between the page's edges, less the menu's 248px from 1024px, with 20px on each side.
    for (const { size, wide } of [
      { size: { width: 1440, height: 900 }, wide: 1152 },
      { size: { width: 1024, height: 768 }, wide: 736 },
      { size: { width: 834, height: 1194 }, wide: 794 },
      { size: { width: 820, height: 1180 }, wide: 780 },
      { size: { width: 768, height: 1024 }, wide: 728 },
    ]) {
      await page.setViewportSize(size);
      await expect(bar(page)).toBeVisible();
      await expect.poll(async () => Math.round((await page.locator("[data-player-bar]").boundingBox())!.width), `${name} at ${size.width}`).toBe(wide);
      await expect.poll(look, `${name} at ${size.width}`).toEqual({ inColumn: true, fromBottom: 16, inside: true, small: 0, sideways: false });
      // Beside a volume slider the times need 900px.
      await expect(times(page), `${name} at ${size.width}`).toHaveCount(wide < 900 ? 0 : 2);
      expect((await wave(page).boundingBox())!.width, `${name} at ${size.width}`).toBeGreaterThanOrEqual(140);
      await expect(bar(page).getByRole("button", { name: "Next track" })).toBeEnabled();
    }
  }
  // A phone on its side, and back: the small bar, and the same sound all along.
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(page.locator("[data-small-bar]").locator("visible=true")).toBeVisible();
  await expect(bar(page)).toHaveCount(0);
  await page.setViewportSize({ width: 1024, height: 768 });
  await expect(bar(page)).toBeVisible();
  expect(await sound(page)).toMatchObject({ src, paused: false });
});

for (const { name, size } of [
  { name: "laptop", size: { width: 1280, height: 800 } },
  { name: "tablet", size: { width: 820, height: 1180 } },
])
  test(`${name}, away from the Queue: a click opens the player, but never from a button or a drag; the volume slides out; one named opener`, async ({ page }) => {
    test.setTimeout(180_000);
    await noBadge(page);
    await holdSound(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await logIn(page, "demo@floortest.test");
    await playFrom(page, "/dashboard/review?view=list");
    await goOn(page, "Floor", /\/dashboard\/floor/);
    await page.setViewportSize(size);
    await expect(play(page)).toHaveAttribute("aria-label", /^Pause /);
    await settled(page);

    // The bare bar, just inside its left edge.
    await bar(page).click({ position: { x: 3, y: 28 } });
    await expect(full(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(full(page)).toBeHidden();
    await expect(opener(page)).toBeFocused();

    // Play, next and previous do their own job.
    await play(page).click();
    await expect(play(page)).toHaveAttribute("aria-label", /^Play /);
    const first = (await opener(page).getAttribute("aria-label"))!;
    await bar(page).getByRole("button", { name: "Next track" }).click();
    await expect(opener(page)).not.toHaveAttribute("aria-label", first);
    await bar(page).getByRole("button", { name: "Previous track" }).click();
    await expect(opener(page)).toHaveAttribute("aria-label", first);
    await expect(play(page)).toHaveAttribute("aria-label", /^Pause /);
    await expect(full(page)).toBeHidden();

    // A drag of the wave that lets go over the title moves the sound, and no more.
    await play(page).click();
    await expect(play(page)).toHaveAttribute("aria-label", /^Play /);
    const at = await middle(wave(page));
    const title = await middle(opener(page));
    await page.mouse.click(at.x, at.y);
    await expect.poll(async () => Math.abs((await sound(page)).at - 0.5) < 0.1).toBe(true);
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    await page.mouse.move(title.x, title.y, { steps: 6 });
    await page.mouse.up();
    await expect.poll(async () => (await sound(page)).at).toBeLessThan(0.05);
    await expect(full(page)).toBeHidden();

    // The volume: out for the pointer, dragged and let go over the title, shut again.
    const volume = bar(page).locator("[data-volume-slide]");
    const slider = bar(page).getByRole("slider", { name: "Volume" });
    await expect(volume).toHaveAttribute("data-volume-slide", "shut");
    await bar(page).getByRole("button", { name: "Mute" }).hover();
    await expect(volume).toHaveAttribute("data-volume-slide", "open");
    await slider.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
    const level = await middle(slider);
    await page.mouse.move(level.x, level.y);
    await page.mouse.down();
    await page.mouse.move(title.x, title.y, { steps: 6 });
    await page.mouse.up();
    await expect(slider).toHaveAttribute("aria-valuetext", "0%");
    await expect(volume).toHaveAttribute("data-volume-slide", "shut");
    await expect(full(page)).toBeHidden();

    // The keyboard reaches both, and Escape shuts the slider alone.
    await bar(page).getByRole("button", { name: "Unmute" }).or(bar(page).getByRole("button", { name: "Mute" })).focus();
    await page.keyboard.press("Tab");
    await expect(slider).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect(slider).toHaveAttribute("aria-valuetext", "5%");
    await page.keyboard.press("Escape");
    await expect(volume).toHaveAttribute("data-volume-slide", "shut");
    await expect(bar(page).getByRole("button", { name: /^Open the player: ./ })).toHaveCount(1);
    for (const key of ["Enter", "Space"]) {
      await opener(page).focus();
      await page.keyboard.press(key);
      await expect(full(page)).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(full(page)).toBeHidden();
      await expect(opener(page)).toBeFocused();
    }
  });

test.describe("iPad", () => {
  test.use({ hasTouch: true, viewport: { width: 820, height: 1180 } });
  test("where a page can't set the volume the speaker stands alone: one tap mutes, no room is kept, and the times stay", async ({ page }) => {
    test.setTimeout(180_000);
    // As iPhone and iPad browsers do: the level reads back as it was.
    await page.addInitScript(() => Object.defineProperty(HTMLMediaElement.prototype, "volume", { configurable: true, get: () => 1, set: () => {} }));
    await holdSound(page);
    await logIn(page, "demo@floortest.test");
    await playFrom(page, "/dashboard/review?view=list");
    await settled(page);
    await expect(bar(page).getByRole("slider", { name: "Volume" })).toHaveCount(0);
    await expect(times(page)).toHaveCount(2);
    const speaker = bar(page).getByRole("button", { name: /^(Mute|Unmute)$/ });
    const edge = await bar(page).evaluate((el) => el.getBoundingClientRect().right);
    const r = (await speaker.boundingBox())!;
    expect(Math.round(edge - r.x - r.width), "nothing but the bar's own edge after the speaker").toBe(8);
    await speaker.tap();
    await expect(speaker).toHaveAttribute("aria-pressed", "true");
    await speaker.tap();
    await expect(speaker).toHaveAttribute("aria-pressed", "false");
    await expect(full(page)).toBeHidden();

    // Text at twice the size: the times and the controls keep clear of each other, and nothing leaves the bar.
    await bar(page).evaluate((el) => {
      const text = [...el.querySelectorAll("span")].map((s) => ({ s, size: parseFloat(getComputedStyle(s).fontSize), line: parseFloat(getComputedStyle(s).lineHeight) }));
      for (const { s, size, line } of text) Object.assign(s.style, { fontSize: `${size * 2}px`, lineHeight: `${line * 2}px` });
    });
    expect(await times(page).evaluateAll((all) => all.filter((t) => t.scrollWidth > t.clientWidth).length), "times that spill over").toBe(0);
    expect(await bar(page).evaluate((el) => el.scrollWidth - el.clientWidth), "past the bar's edge").toBeLessThanOrEqual(0);

    await times(page).last().tap();
    await expect(full(page)).toBeVisible();
  });
});

test("loading can't be pressed; connection lost says Couldn't play, keeps the title and the wave still, and Try again plays on", async ({ page }) => {
  test.setTimeout(180_000);
  await holdSound(page);
  await page.setViewportSize({ width: 1024, height: 768 });
  await logIn(page, "demo@floortest.test");
  const audio = await audioAnswers(page);
  audio.answer = "never";
  await playFrom(page, "/dashboard/review?view=list");
  await expect(play(page)).toHaveAttribute("aria-label", "Loading");
  await expect(play(page)).toHaveAttribute("aria-disabled", "true");
  await expect(opener(page)).toHaveAccessibleDescription("Loading");
  await play(page).dispatchEvent("click");
  await expect(play(page)).toHaveAttribute("aria-label", "Loading");
  await expect(full(page)).toBeHidden();

  audio.answer = "sound";
  await playFrom(page, "/dashboard/review?view=list");
  await expect(play(page)).toHaveAttribute("aria-label", /^Pause /);
  await settled(page);
  const title = opener(page).locator("span.truncate").first();
  const places = async () => [title, wave(page)].reduce<Promise<number[]>>(async (all, part) => { const b = (await part.boundingBox())!; return [...(await all), Math.round(b.x), Math.round(b.y), Math.round(b.width)]; }, Promise.resolve([]));
  const before = await places();

  audio.answer = "offline";
  // The next piece of the file fails to arrive: the element's own error, as when a link runs out mid-track.
  await page.evaluate(() => {
    const { sound: a } = window as unknown as { sound: HTMLAudioElement };
    Object.defineProperty(a, "error", { value: { code: 2 }, configurable: true });
    a.dispatchEvent(new Event("error"));
    delete (a as unknown as { error?: unknown }).error;
  });
  await expect(play(page)).toHaveAttribute("aria-label", "Try again");
  await expect(opener(page)).toContainText("Couldn't play");
  await expect(opener(page)).toHaveAccessibleDescription("Couldn't play");
  await expect(bar(page).getByRole("status")).toHaveText("Couldn't play");
  await expect(page.locator("[data-toast]").filter({ hasText: "This track won't play right now" })).toHaveCount(1);
  expect(await places(), "nothing moves").toEqual(before);
  // The wave is a picture now: no slider, and pressing it neither moves the sound nor opens the player.
  await expect(bar(page).getByRole("slider", { name: /^Seek / })).toHaveCount(0);
  await wave(page).click();
  await expect(full(page)).toBeHidden();
  await expect(bar(page).getByRole("button", { name: "Next track" })).toBeEnabled();

  audio.answer = "sound";
  await play(page).click();
  await expect(play(page)).toHaveAttribute("aria-label", /^Pause /);
  await expect(opener(page)).not.toContainText("Couldn't play");
  await expect(bar(page).getByRole("slider", { name: /^Seek / })).toBeVisible();
});

test("a track that is gone: Not available, no play button, no word about the connection; the keyboard moves to the opener and Next goes on", async ({ page }) => {
  test.setTimeout(180_000);
  await holdSound(page);
  await page.setViewportSize({ width: 1024, height: 768 });
  await logIn(page, "demo@floortest.test");
  const audio = await audioAnswers(page);
  await playFrom(page, "/dashboard/review?view=list");
  await expect(play(page)).toHaveAttribute("aria-label", /^Pause /);
  await settled(page);
  const next = bar(page).getByRole("button", { name: "Next track" });
  const place = await next.boundingBox();
  await play(page).focus();

  audio.answer = "gone";
  await page.evaluate(() => {
    const { sound: a } = window as unknown as { sound: HTMLAudioElement };
    Object.defineProperty(a, "error", { value: { code: 2 }, configurable: true });
    a.dispatchEvent(new Event("error"));
    delete (a as unknown as { error?: unknown }).error;
  });
  await expect(opener(page)).toContainText("Not available");
  await expect(bar(page).getByRole("status")).toHaveText("Not available");
  await expect(play(page)).toHaveCount(0);
  await expect(opener(page)).toBeFocused();
  expect(await next.boundingBox(), "its space stays empty").toEqual(place);
  await expect(bar(page).getByRole("slider", { name: /^Seek / })).toHaveCount(0);
  await expect(page.locator("[data-toast]").filter({ hasText: "This track won't play right now" })).toHaveCount(0);

  audio.answer = "sound";
  await next.click();
  await expect(play(page)).toHaveAttribute("aria-label", /^Pause /);
  await expect(opener(page)).not.toContainText("Not available");
});

test("the bar for selected tracks stands on the player bar, and a message above both", async ({ page }) => {
  test.setTimeout(180_000);
  await holdSound(page);
  await page.setViewportSize({ width: 1024, height: 768 });
  await logIn(page, "demo@floortest.test");
  await playFrom(page, "/dashboard/collections/2");
  await page.getByRole("button", { name: "Select", exact: true }).click();
  await page.getByRole("checkbox", { name: /^Select (?!all)/ }).first().check();
  const selected = page.getByRole("region", { name: "Selected tracks" });
  await expect(selected).toBeVisible();
  await settled(page);
  const edges = async () => ({ selected: (await selected.boundingBox())!, player: (await page.locator("[data-player-bar]").boundingBox())! });
  const { selected: s, player: p } = await edges();
  expect(s.y + s.height).toBeLessThan(p.y);
  const region = await page.locator("[data-toast-region]").first().evaluate((el) => innerHeight - parseFloat(getComputedStyle(el).bottom));
  expect(region).toBeLessThanOrEqual(s.y);
  const fromBottom = (part: ReturnType<Page["locator"]>) => part.evaluate((el) => Math.round(innerHeight - el.getBoundingClientRect().bottom));
  expect(await fromBottom(selected), "where it stands at normal text size").toBe(96);

  // Text at twice the size, with a message up: each keeps its distance from the one under it, and the page's end from them all.
  const audio = await audioAnswers(page);
  audio.answer = "offline";
  await page.evaluate(() => {
    const { sound: a } = window as unknown as { sound: HTMLAudioElement };
    Object.defineProperty(a, "error", { value: { code: 2 }, configurable: true });
    a.dispatchEvent(new Event("error"));
    delete (a as unknown as { error?: unknown }).error;
  });
  const message = page.locator("[data-toast]").filter({ hasText: "This track won't play right now" });
  await expect(message).toBeVisible();
  await page.evaluate(() => {
    const text = [...document.querySelectorAll<HTMLElement>(":is([data-player-bar], [data-batch-bar], [data-toast]) *")].filter((el) => el.style).map((el) => ({ el, size: parseFloat(getComputedStyle(el).fontSize), line: parseFloat(getComputedStyle(el).lineHeight) }));
    for (const { el, size, line } of text) Object.assign(el.style, { fontSize: `${size * 2}px`, lineHeight: line ? `${line * 2}px` : "" });
  });
  const gaps = () =>
    page.evaluate(() => {
      const at = (what: string) => document.querySelector(what)!.getBoundingClientRect();
      const [player, selected, message] = [at("[data-player-bar]"), at("[data-batch-bar]"), at("[data-toast]")];
      const end = innerHeight - parseFloat(getComputedStyle(document.querySelector("#main")!).paddingBottom);
      const [over, above] = [player.top - selected.bottom, selected.top - message.bottom];
      return { grew: player.height > 64, overPlayer: over >= 19 && over <= 21, overSelected: above >= 15 && above <= 23, endClear: end <= message.top };
    });
  await expect.poll(gaps).toEqual({ grew: true, overPlayer: true, overSelected: true, endClear: true });
});
