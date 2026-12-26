import sharp from "sharp";
import { expect, holdSound, hydrated, logIn, test, wav } from "./fixtures";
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

  // The cover is the link the server picked (the full picture) or the placeholder, and it is a picture that loaded.
  const cover = full.locator("[data-player-cover]");
  await expect(cover).toHaveAttribute("src", /(\/icons\/mini-art\.svg|^\/api\/(track|collection)-art\/\d+\?v=[^&]+)$/);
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

test("a track played from a project shows the project's cover in every player", async ({ page }) => {
  test.setTimeout(180_000);
  await logIn(page, "demo@floortest.test");
  await page.goto("/dashboard/collections?tab=projects");
  const add = page.getByRole("button", { name: "Add", exact: true });
  await hydrated(add);
  await add.click();
  await page.getByRole("menuitem", { name: /^Project/ }).click();
  const create = page.getByRole("dialog", { name: "New project" });
  await create.getByLabel("Name").fill("Covered project");
  await create.getByRole("button", { name: "Create project" }).click();
  await page.waitForURL(/\/dashboard\/projects\/\d+$/, { timeout: 60_000 });
  const id = Number(page.url().split("/").pop());
  const file = wav(4);
  const start = await page.request.post("/api/music/upload", { data: { fileName: "Covered.wav", size: file.length, title: "Covered", artist: "E2E", genre: "House", folderId: id } });
  expect(start.ok(), await start.text()).toBe(true);
  const { uploadId, target } = (await start.json()) as { uploadId: string; target: { url: string; headers: Record<string, string> } };
  expect((await page.request.put(target.url, { headers: target.headers, data: file })).ok()).toBe(true);
  expect((await page.request.post("/api/music/upload/complete", { data: { uploadId, duration: 4 } })).status()).toBe(200);
  const art = await page.request.post(`/api/folder-art/project/${id}`, { multipart: { file: { name: "cover.png", mimeType: "image/png", buffer: await sharp({ create: { width: 600, height: 600, channels: 3, background: "#3a5f4b" } }).png().toBuffer() } } });
  expect(art.ok(), await art.text()).toBe(true);

  // The bar has the small copy, and so has the laptop's card, where it is 44px. On a phone the full player has the full
  // picture, asked for only once it is opened.
  const link = `/api/folder-art/project/${id}\\?v=[^&]+`;
  const small = new RegExp(`^${link}&size=thumb$`);
  const big = new RegExp(`^${link}$`);
  // The page's own play button, then the track's row, on a phone and on a laptop.
  for (const { size, press, full } of [
    { size: { width: 390, height: 844 }, press: "Play Covered project", full: true },
    { size: { width: 1280, height: 800 }, press: "Play Covered", full: false },
  ]) {
    await page.setViewportSize(size);
    await page.goto(`/dashboard/projects/${id}`);
    const play = page.getByRole("button", { name: press, exact: true });
    await hydrated(play);
    await play.click();
    const opener = page.locator("[data-open-player]").locator("visible=true");
    const width = (shown: ReturnType<Page["locator"]>) => shown.evaluate((el: HTMLImageElement) => (el.complete ? el.naturalWidth : 0));
    const inBar = opener.locator("[data-player-cover]");
    const inFull = player(page).locator("[data-player-cover]");
    await expect(inBar).toHaveAttribute("src", small);
    await expect.poll(() => width(inBar)).toBe(192);
    if (full) expect(await width(inFull), "a closed player fetches no full picture").toBe(0);
    await opener.click();
    await expect(inFull).toHaveAttribute("src", full ? big : small);
    await expect.poll(() => width(inFull)).toBe(full ? 600 : 192);
  }

  // Nothing in a project can be kept: the wide bar has no heart and keeps no room for one.
  await page.keyboard.press("Escape");
  await expect(player(page)).toBeHidden();
  const bar = page.locator("[data-full-bar]");
  await expect(bar.locator("[data-heart]")).toHaveCount(0);
  const [time, volume] = [(await bar.locator(TOTAL).boundingBox())!, (await bar.locator("[data-volume-slide]").boundingBox())!];
  expect(Math.round(volume.x - time.x - time.width)).toBe(12);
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

type Sound = Window & { sound: HTMLAudioElement; seeks: number };
/** Pauses the held sound at `at` seconds, so nothing but the test moves it, and counts every jump from then on. */
const stillAt = (page: Page, at: number) =>
  page.evaluate(async (to) => {
    const w = window as unknown as Sound;
    w.sound.pause();
    await new Promise((done) => {
      w.sound.addEventListener("seeked", done, { once: true });
      w.sound.currentTime = to;
    });
    w.seeks = 0;
    w.sound.addEventListener("seeking", () => w.seeks++);
  }, at);
/** How often the sound has moved. A move shows in `currentTime` before its "seeking" event is counted, so one under way ends first. */
const seeks = (page: Page) =>
  page.evaluate(async () => {
    const w = window as unknown as Sound;
    if (w.sound.seeking) await new Promise((done) => w.sound.addEventListener("seeked", done, { once: true }));
    await new Promise((done) => setTimeout(done));
    return w.seeks;
  });
const place = (page: Page) => page.evaluate(() => { const a = (window as unknown as Sound).sound; return a.currentTime / a.duration; });
const loaded = (page: Page) => expect.poll(() => page.evaluate(() => (window as unknown as Sound).sound.duration > 0)).toBe(true);

async function openPlayer(page: Page, size: { width: number; height: number }) {
  await holdSound(page);
  await page.setViewportSize(size);
  await logIn(page, "demo@floortest.test");
  await page.goto("/dashboard/review");
  await playFirst(page);
  await page.locator("[data-open-player]").locator("visible=true").click();
  await expect(player(page)).toBeVisible();
  await loaded(page);
}

const SIZES = [{ name: "laptop", size: { width: 1280, height: 800 } }, { name: "phone", size: { width: 390, height: 844 } }];
/** The edge, then the line inside it: lime and black on the light circle by night, black and white on the black one by day. */
const THEMES = [
  { theme: "night", edge: "rgb(213, 255, 72)", line: "rgb(13, 13, 13)" },
  { theme: "day", edge: "rgb(13, 13, 13)", line: "rgb(255, 255, 255)" },
];
for (const { name, size, theme, edge, line } of SIZES.flatMap((s) => THEMES.map((t) => ({ ...s, ...t })))) {
  test(`${name}, ${theme}: play has no mark when a mouse opened the player; by keyboard its own edge changes, with nothing outside it`, async ({ page, baseURL }) => {
    await page.context().addCookies([{ name: "ft_theme", value: theme, url: baseURL! }]);
    await openPlayer(page, size);
    await expect(page.locator("#theme-root")).toHaveClass(new RegExp(`(^| )theme-${theme}( |$)`));
    const full = player(page);
    const play = full.locator("[data-autofocus]");
    const look = () =>
      play.evaluate((node) => {
        const el = node as HTMLElement;
        const s = getComputedStyle(el);
        const ring = el.querySelector<HTMLElement>("[data-buffer-ring]")!;
        return {
          outline: s.outlineStyle,
          edge: s.boxShadow,
          round: parseFloat(s.borderTopLeftRadius) >= el.offsetWidth / 2,
          place: [el.offsetLeft, el.offsetTop, el.offsetWidth, el.offsetHeight],
          ring: [ring.offsetLeft, ring.offsetWidth],
        };
      });
    await expect(play).toBeFocused();
    const plain = await look();
    expect(plain).toMatchObject({ outline: "none", edge: "none", round: true });
    const marked = { ...plain, edge: `${edge} 0px 0px 0px 2px inset, ${line} 0px 0px 0px 4px inset` };
    // Away and back by keyboard: the edge shows; the same circle in the same place, and so is its loading ring.
    await page.keyboard.press("Tab");
    await page.keyboard.press("Shift+Tab");
    await expect(play).toBeFocused();
    expect(await look()).toEqual(marked);
    // Opened by keyboard: the edge is there from the start.
    await page.keyboard.press("Escape");
    await expect(full).toBeHidden();
    await page.keyboard.press("Enter");
    await expect(play).toBeFocused();
    await expect.poll(look).toEqual(marked);
    // Closed with Escape, so its opener has the keyboard's focus, then opened with a click: no mark.
    await page.keyboard.press("Escape");
    await expect(full).toBeHidden();
    const opener = page.locator("[data-open-player]").locator("visible=true");
    await expect(opener).toBeFocused();
    await opener.click();
    await expect(play).toBeFocused();
    await expect.poll(look).toEqual(plain);
    // A key brings the mark, a click on play takes it away again.
    await page.keyboard.press("Tab");
    await page.keyboard.press("Shift+Tab");
    await expect.poll(look).toEqual(marked);
    await play.click();
    await expect.poll(look).toEqual(plain);
    await page.keyboard.press("Tab");
    await page.keyboard.press("Shift+Tab");
    await expect.poll(look).toEqual(marked);
    // High contrast drops shadows: the system's own colour, on the edge.
    await page.emulateMedia({ forcedColors: "active" });
    await expect(play).toHaveCSS("outline-style", "solid");
    await expect(play).toHaveCSS("outline-offset", "-2px");
  });
}

/** The wide bar, and the track's length on it, right after the wave. */
const WIDE = "[data-player-bar] > div:last-child";
const TOTAL = 'div:has(> [aria-label^="Seek "]) + span';

test("the wide bar's play and a callout page's big play stay round when a key follows a click", async ({ page }) => {
  test.setTimeout(180_000);
  await holdSound(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await logIn(page, "demo@floortest.test");
  const look = (play: Locator) =>
    play.evaluate((node) => {
      const el = node as HTMLElement;
      const s = getComputedStyle(el);
      const root = getComputedStyle(document.getElementById("theme-root")!);
      const colour = (name: string) => {
        const probe = document.body.appendChild(document.createElement("i"));
        probe.style.color = root.getPropertyValue(name);
        const found = getComputedStyle(probe).color;
        probe.remove();
        return found;
      };
      return { outline: s.outlineStyle, round: parseFloat(s.borderTopLeftRadius) >= el.offsetWidth / 2, edge: s.boxShadow, fill: colour("--desk-fill"), symbol: colour("--desk-on-pri") };
    });
  const check = async (play: Locator, filled: boolean) => {
    await play.click();
    await expect(play).toBeFocused();
    // The key after the click is what turned it into a square.
    await page.keyboard.press("ArrowRight");
    await expect(play).toBeFocused();
    const { fill, symbol } = await look(play);
    expect(fill).toMatch(/^rgb/);
    await expect.poll(() => look(play)).toEqual({ outline: "none", round: true, edge: `${fill} 0px 0px 0px 2px inset${filled ? `, ${symbol} 0px 0px 0px 4px inset` : ""}`, fill, symbol });
  };

  await page.goto("/dashboard/review");
  await playFirst(page);
  await check(page.locator(WIDE).getByRole("button", { name: /^(Play|Pause) / }), false);

  await page.goto("/dashboard/collections/2");
  const big = page.locator('main button[aria-label^="Shuffle "] + button').locator("visible=true").first();
  await hydrated(big);
  await check(big, true);
});

test("laptop: a click anywhere on the wide bar opens the full player, except on its controls and the wave", async ({ page }) => {
  await holdSound(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await logIn(page, "demo@floortest.test");
  await page.goto("/dashboard/review");
  await playFirst(page);
  await loaded(page);
  const full = player(page);
  const bar = page.locator(WIDE);
  const opener = bar.locator("[data-open-player]");
  const total = bar.locator(TOTAL);
  const middle = async (part: Locator) => {
    const r = (await part.boundingBox())!;
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  };
  const shut = async () => {
    await page.keyboard.press("Escape");
    await expect(full).toBeHidden();
    await expect(opener).toBeFocused();
  };

  // The time, then the bare bar just inside its left edge.
  await total.click();
  await expect(full).toBeVisible();
  await shut();
  await bar.click({ position: { x: 3, y: 28 } });
  await expect(full).toBeVisible();
  await shut();

  // The wave, a drag that starts on it and lets go over the time, and play: each does its own job only.
  const wave = await middle(bar.getByRole("slider", { name: /^Seek / }));
  const time = await middle(total);
  // Paused, so nothing but the click moves the sound.
  await stillAt(page, 0.2);
  const play = bar.locator("[data-round-play]");
  await expect(play).toHaveAttribute("aria-label", /^Play /);
  await page.mouse.click(wave.x, wave.y);
  await expect.poll(async () => Math.abs((await place(page)) - 0.5) < 0.1).toBe(true);
  await expect(full).toBeHidden();
  await page.mouse.move(wave.x, wave.y);
  await page.mouse.down();
  await page.mouse.move(time.x, time.y, { steps: 5 });
  await page.mouse.up();
  await expect(full).toBeHidden();
  await play.click();
  await expect(play).toHaveAttribute("aria-label", /^Pause /);
  await expect(full).toBeHidden();
  await stillAt(page, 0.2);
  // Just above the drawn wave is still the wave: 44px to press.
  await page.mouse.click(wave.x, wave.y - 19);
  await expect.poll(async () => Math.abs((await place(page)) - 0.5) < 0.1).toBe(true);
  await expect(full).toBeHidden();
  // A press that starts on the bar and lets go somewhere else on it isn't a click.
  await page.mouse.move(time.x, time.y);
  await page.mouse.down();
  await page.mouse.move(time.x - 200, time.y, { steps: 5 });
  await page.mouse.up();
  await expect(full).toBeHidden();

  // Previous, which is off on the first track, then Next and Previous: they change the track and open nothing.
  const previous = bar.getByRole("button", { name: "Previous track" });
  await expect(previous).toBeDisabled();
  const off = await middle(previous);
  await page.mouse.click(off.x, off.y);
  await expect(full).toBeHidden();
  const first = (await opener.getAttribute("aria-label"))!;
  await bar.getByRole("button", { name: "Next track" }).click();
  await expect(opener).not.toHaveAttribute("aria-label", first);
  await expect(full).toBeHidden();
  await previous.click();
  await expect(opener).toHaveAttribute("aria-label", first);
  await expect(full).toBeHidden();
  // Keep, and back again, so the list is as it was. Each answer is saved before the next press.
  const heart = bar.locator("[data-heart]");
  await heart.click();
  await expect(page.locator("[data-toast]").filter({ hasText: "added to Prepare for set" })).toBeVisible();
  await expect(heart).toHaveAttribute("aria-pressed", "true");
  await expect(full).toBeHidden();
  await heart.click();
  await expect(page.locator("[data-toast]").filter({ hasText: "is back in Needs review" })).toBeVisible();
  await expect(heart).toHaveAttribute("aria-pressed", "false");
  await expect(full).toBeHidden();
});

test("laptop: the wide bar opens the full player from a real, named button, by Enter and by Space", async ({ page }) => {
  await holdSound(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await logIn(page, "demo@floortest.test");
  await page.goto("/dashboard/review");
  await playFirst(page);
  const full = player(page);
  const bar = page.locator("[data-full-bar]");
  // The only one on the bar, and the bar itself is not a second one.
  const opener = bar.getByRole("button", { name: /^Open the player: ./ });
  await expect(opener).toHaveCount(1);
  await expect(opener).toHaveAttribute("aria-haspopup", "dialog");
  expect(await bar.evaluate((el) => [el.getAttribute("role"), el.getAttribute("tabindex")])).toEqual([null, null]);
  // Its name says what is playing, as the bar shows it.
  const title = (await opener.locator("span span").first().textContent())!;
  await expect(opener).toHaveAccessibleName(new RegExp(`^Open the player: ${title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
  for (const key of ["Enter", "Space"]) {
    // Reached with Tab: Previous is off on the first track, so it comes just before play.
    await bar.getByRole("button", { name: /^(Play|Pause) / }).focus();
    await page.keyboard.press("Shift+Tab");
    await expect(opener).toBeFocused();
    await page.keyboard.press(key);
    await expect(full).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(full).toBeHidden();
    await expect(opener).toBeFocused();
  }
});

test("laptop: the wide bar's volume slides out like the large card's, and never opens the player", async ({ page }) => {
  await holdSound(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await logIn(page, "demo@floortest.test");
  await page.goto("/dashboard/review");
  await playFirst(page);
  const full = player(page);
  const bar = page.locator(WIDE);
  const volume = bar.locator("[data-volume-slide]");
  const speaker = bar.getByRole("button", { name: /^(Mute|Unmute)$/ });
  const slider = bar.getByRole("slider", { name: "Volume" });
  const state = (is: "open" | "shut") => expect(volume).toHaveAttribute("data-volume-slide", is);
  await state("shut");
  await page.locator("[data-player-bar]").evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
  const room = await volume.boundingBox();

  // The pointer brings it out and nothing moves; a click on the speaker mutes, and no more.
  await speaker.hover();
  await state("open");
  expect(await volume.boundingBox()).toEqual(room);
  await speaker.click();
  await expect(speaker).toHaveAttribute("aria-pressed", "true");
  await speaker.click();
  // Dragged and let go over the time: it stays out until then, and the full player stays shut.
  await slider.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
  const r = (await slider.boundingBox())!;
  const time = (await bar.locator(TOTAL).boundingBox())!;
  await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2);
  await page.mouse.down();
  await page.mouse.move(time.x + time.width / 2, time.y + time.height / 2, { steps: 5 });
  await page.waitForTimeout(500);
  await state("open");
  await page.mouse.up();
  await state("shut");
  await expect(slider).toHaveAttribute("aria-valuetext", "0%");
  await expect(full).toBeHidden();

  // The Queue's keys work straight after the drag: J opens the next track, and Shift+↑ is the volume, which leaves the
  // slider shut. The note over the bar shows the level.
  const rows = page.locator("[data-row]");
  await expect(rows.nth(0)).toHaveAttribute("aria-current", "true");
  await page.keyboard.press("j");
  await expect(rows.nth(1)).toHaveAttribute("aria-current", "true");
  await page.keyboard.press("Shift+ArrowUp");
  await expect(slider).toHaveAttribute("aria-valuetext", "10%");
  await state("shut");

  // After a click on the speaker they still do, and don't bring the slider back.
  await speaker.click();
  await page.mouse.move(time.x + time.width / 2, time.y + time.height / 2);
  await state("shut");
  await page.keyboard.press("j");
  await expect(rows.nth(2)).toHaveAttribute("aria-current", "true");
  await state("shut");
  await speaker.click();
  await page.mouse.move(time.x + time.width / 2, time.y + time.height / 2);
  await state("shut");

  // The keyboard: Tab to the speaker, then to the slider; Escape shuts only the slider.
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  await expect(speaker).toBeFocused();
  await state("open");
  await page.keyboard.press("Tab");
  await expect(slider).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(slider).toHaveAttribute("aria-valuetext", "15%");
  await page.keyboard.press("Escape");
  await state("shut");
  await expect(speaker).toBeFocused();

  // Shut, its room is the bar's again.
  await page.mouse.click(r.x + r.width - 10, r.y + r.height / 2);
  await expect(full).toBeVisible();
});

test("the test link's Preview strip doesn't push the player bar off the screen", async ({ page }) => {
  await holdSound(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await logIn(page, "demo@floortest.test");
  await page.goto("/dashboard/review");
  await playFirst(page);
  const frame = () =>
    page.evaluate(() => {
      const bar = document.querySelector("[data-player-bar]")!.getBoundingClientRect();
      const menu = document.querySelector("#desk-menu")!;
      return { underBar: Math.round(innerHeight - bar.bottom), scrolls: document.documentElement.scrollHeight > innerHeight, menuFits: getComputedStyle(menu).position === "fixed" || menu.getBoundingClientRect().bottom <= innerHeight };
    });
  const fits = { underBar: 16, scrolls: false, menuFits: true };
  // As on the live site, where there is no strip.
  await expect.poll(frame).toEqual(fits);
  // The strip only shows on a Vercel preview, so it is put in here as app/layout.tsx writes it.
  const strip = await page.evaluate(() => {
    document.body.classList.add("md:[--preview-strip:1.5rem]");
    const p = document.createElement("p");
    p.className = "bg-(--desk-banner) px-4 py-1 text-center text-xs font-medium text-(--desk-on-banner)";
    p.textContent = "Preview · test data only, separate from the live site";
    document.body.prepend(p);
    return p.getBoundingClientRect().height;
  });
  expect(strip).toBe(24);
  await expect.poll(frame).toEqual(fits);
  // An iPad.
  await page.setViewportSize({ width: 820, height: 1180 });
  await expect.poll(frame).toEqual(fits);
});

test("laptop: dragging the wave moves the marker, and the sound once, on release; Escape leaves it", async ({ page }) => {
  await openPlayer(page, { width: 1280, height: 800 });
  const full = player(page);
  await stillAt(page, 0);
  const wave = full.getByRole("slider", { name: /^Seek / });
  const r = (await wave.boundingBox())!;
  const x = (part: number) => r.x + r.width * part;
  const y = r.y + r.height / 2;
  const marker = async () => Number(await wave.getAttribute("aria-valuenow"));

  await page.mouse.move(x(0.2), y);
  await page.mouse.down();
  await page.mouse.move(x(0.6), y, { steps: 8 });
  expect(Math.abs((await marker()) - 60)).toBeLessThanOrEqual(1);
  // The time over the wave follows the marker; the sound hasn't moved.
  const shown = (await wave.getAttribute("aria-valuetext"))!.split(" of ")[0];
  expect(shown).not.toBe("0:00");
  await expect(full.locator("[data-player-main] p").first().locator("span").first()).toHaveText(shown);
  expect(await seeks(page)).toBe(0);
  await page.mouse.up();
  await expect.poll(() => place(page)).toBeCloseTo(0.6, 1);
  expect(await seeks(page)).toBe(1);

  // Escape during a drag ends the drag only.
  await page.mouse.move(x(0.6), y);
  await page.mouse.down();
  await page.mouse.move(x(0.3), y, { steps: 4 });
  await page.keyboard.press("Escape");
  await expect.poll(marker).toBeGreaterThan(55);
  await page.mouse.up();
  expect(await seeks(page)).toBe(1);
  await expect(full).toBeVisible();

  // Let go over the dimmed page: it still counts, and the player stays open.
  await page.mouse.move(x(0.6), y);
  await page.mouse.down();
  await page.mouse.move(x(0.3), y, { steps: 4 });
  await page.mouse.move(20, 20, { steps: 4 });
  await page.mouse.up();
  await expect.poll(() => place(page)).toBeLessThan(0.02);
  expect(await seeks(page)).toBe(2);
  await expect(full).toBeVisible();

  // A click and the arrow keys work as before.
  await wave.click({ position: { x: r.width / 2, y: r.height / 2 } });
  await expect.poll(() => place(page)).toBeCloseTo(0.5, 1);
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => place(page)).toBeGreaterThan(0.51);
  expect(await seeks(page)).toBe(4);
});

test("laptop: no outline round the wave when it is pressed or dragged with a mouse; the keyboard still gets one", async ({ page }) => {
  await openPlayer(page, { width: 1280, height: 800 });
  await stillAt(page, 0);
  const wave = player(page).getByRole("slider", { name: /^Seek / });
  const outline = () => wave.evaluate((el) => getComputedStyle(el).outlineStyle);
  const r = (await wave.boundingBox())!;
  const y = r.y + r.height / 2;
  await page.mouse.move(r.x + r.width * 0.2, y);
  await page.mouse.down();
  await expect(wave).toBeFocused();
  expect(await outline(), "pressed").toBe("none");
  await page.mouse.move(r.x + r.width * 0.6, y, { steps: 8 });
  expect(await outline(), "dragged").toBe("none");
  await page.mouse.up();
  await expect(wave).toBeFocused();
  expect(await outline(), "let go").toBe("none");
  // Away and back with Tab.
  await page.keyboard.press("Shift+Tab");
  await expect(wave).not.toBeFocused();
  await page.keyboard.press("Tab");
  await expect(wave).toBeFocused();
  await expect(wave).toHaveCSS("outline-style", "solid");
  await expect(wave).toHaveCSS("outline-width", "2px");
});

test("phone: dragging the position moves the sound once, on release", async ({ page }) => {
  await openPlayer(page, { width: 390, height: 844 });
  await stillAt(page, 0);
  const bar = player(page).getByRole("slider", { name: "Position" });
  const r = (await bar.boundingBox())!;
  const y = r.y + r.height / 2;
  await page.mouse.move(r.x + r.width * 0.2, y);
  await page.mouse.down();
  await page.mouse.move(r.x + r.width * 0.7, y, { steps: 8 });
  expect(Number(await bar.inputValue())).toBeGreaterThan(0);
  expect(await seeks(page)).toBe(0);
  await page.mouse.up();
  await expect.poll(() => seeks(page)).toBe(1);
  expect(await place(page)).toBeGreaterThan(0.5);
  const at = Number(await bar.inputValue());
  await page.keyboard.press("ArrowLeft");
  await expect.poll(() => seeks(page)).toBe(2);
  await expect(bar).toHaveValue(String(at - 1));
});

test("laptop: the volume slides out for the pointer, the keyboard and a finger, and goes away after", async ({ page }) => {
  await openPlayer(page, { width: 1280, height: 800 });
  const full = player(page);
  const box = full.locator("[data-volume-slide]");
  const speaker = full.getByRole("button", { name: /^(Mute|Unmute)$/ });
  const slider = full.getByRole("slider", { name: "Volume" });
  const state = (is: "open" | "shut") => expect(box).toHaveAttribute("data-volume-slide", is);
  const away = { x: 300, y: 130 };
  await state("shut");
  // Measured once the player has scaled in.
  await full.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
  const room = await box.boundingBox();

  // The pointer: out, and gone soon after it leaves. A click mutes and leaves the slider out.
  await speaker.hover();
  await state("open");
  expect(await box.boundingBox()).toEqual(room);
  await speaker.click();
  await expect(speaker).toHaveAttribute("aria-pressed", "true");
  await state("open");
  await speaker.click();
  await page.mouse.move(away.x, away.y);
  await state("shut");

  // Dragged and let go over the dimmed page: open until then, and the player stays.
  await speaker.hover();
  await state("open");
  // Pressed once the slider has slid out: the part still under the clip can't be pressed.
  await slider.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
  const r = (await slider.boundingBox())!;
  await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2);
  await page.mouse.down();
  await page.mouse.move(20, r.y, { steps: 5 });
  await page.waitForTimeout(500);
  await state("open");
  await page.mouse.up();
  await state("shut");
  await expect(slider).toHaveAttribute("aria-valuetext", "0%");
  await expect(full).toBeVisible();

  // The keyboard: Tab reaches the speaker, then the slider. Escape shuts the slider, the next one the player.
  await full.getByRole("button", { name: "Forward 10 seconds" }).focus();
  await page.keyboard.press("Tab");
  await expect(speaker).toBeFocused();
  await state("open");
  await page.keyboard.press("Tab");
  await expect(slider).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(slider).toHaveAttribute("aria-valuetext", "5%");
  await page.keyboard.press("Escape");
  await state("shut");
  await expect(speaker).toBeFocused();
  await expect(full).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(full).toBeHidden();
});

test.describe("touch laptop", () => {
  test.use({ hasTouch: true });
  test("the first tap on the speaker only opens the volume, and a tap elsewhere only shuts it", async ({ page }) => {
    await openPlayer(page, { width: 1280, height: 800 });
    const full = player(page);
    const box = full.locator("[data-volume-slide]");
    const speaker = full.getByRole("button", { name: /^(Mute|Unmute)$/ });
    await speaker.tap();
    await expect(box).toHaveAttribute("data-volume-slide", "open");
    await expect(speaker).toHaveAttribute("aria-pressed", "false");
    await speaker.tap();
    await expect(speaker).toHaveAttribute("aria-pressed", "true");
    await full.getByRole("button", { name: "Close player" }).tap();
    await expect(box).toHaveAttribute("data-volume-slide", "shut");
    await expect(full).toBeVisible();
    await full.getByRole("button", { name: "Close player" }).tap();
    await expect(full).toBeHidden();

    // The wide bar behind it: the same first tap; a tap on the time shuts the slider, the next one opens the player.
    const bar = page.locator(WIDE);
    const slide = bar.locator("[data-volume-slide]");
    await bar.getByRole("button", { name: "Unmute" }).tap();
    await expect(slide).toHaveAttribute("data-volume-slide", "open");
    // The finger sets the level too, and opens nothing.
    const level = bar.getByRole("slider", { name: "Volume" });
    await level.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
    await level.tap({ position: { x: 48, y: 22 } });
    await expect(level).toHaveAttribute("aria-valuetext", /^(45|50|55)%$/);
    await expect(slide).toHaveAttribute("data-volume-slide", "open");
    await expect(full).toBeHidden();
    const time = bar.locator(TOTAL);
    await time.tap();
    await expect(slide).toHaveAttribute("data-volume-slide", "shut");
    await expect(full).toBeHidden();
    await time.tap();
    await expect(full).toBeVisible();
  });
});

test("laptop: the count in Up next is right as soon as an answer is undone", async ({ page }) => {
  await openPlayer(page, { width: 1280, height: 800 });
  const full = player(page);
  const count = full.getByText(/^\d+ more waiting$/);
  const before = await count.innerText();
  await full.getByRole("button", { name: "Next track" }).click();
  await full.getByRole("button", { name: "Not for me", exact: true }).click();
  const said = full.locator("[data-toast]").filter({ hasText: "Not for me: " });
  await expect(said).toBeVisible();
  await full.getByRole("button", { name: "Previous track" }).click();
  await expect(full.getByText(before, { exact: true })).toHaveCount(0);
  const saved = page.waitForResponse((res) => res.request().method() === "POST" && new URL(res.url()).pathname === "/dashboard/review");
  await said.getByRole("button", { name: "Undo" }).click();
  await expect(count).toHaveText(before);
  expect((await saved).ok()).toBe(true);
});

test("laptop: a newer answer in the player takes the older one's message away, so only its own Undo is left", async ({ page }) => {
  await openPlayer(page, { width: 1280, height: 800 });
  const full = player(page);
  const heart = full.locator("[data-heart]");
  const said = (text: string) => full.locator("[data-toast]").filter({ hasText: text });
  // A press while the last answer is still settling does nothing, so press until the heart says so.
  const press = (kept: boolean) =>
    expect(async () => {
      await heart.click();
      await expect(heart).toHaveAttribute("aria-pressed", String(kept), { timeout: 500 });
    }).toPass();

  await full.getByRole("button", { name: "Not for me", exact: true }).click();
  await expect(said("Not for me: ")).toBeVisible();
  await press(true);
  await expect(said("added to Prepare for set")).toBeVisible();
  await expect(said("Not for me: ")).toHaveCount(0);
  await said("added to Prepare for set").getByRole("button", { name: "Undo" }).click();
  await expect(full.getByText("Playing from Not for me")).toBeVisible();
  await expect(full.locator("[data-toast]")).toHaveCount(0);

  // Back to waiting, as the next test expects it.
  await press(true);
  await expect(said("added to Prepare for set")).toBeVisible();
  await press(false);
  await expect(said("is back in Needs review")).toBeVisible();
});

test("phone: a track with artwork shows the full picture in the full player, asked for only once it is opened", async ({ page }) => {
  test.setTimeout(180_000);
  await holdSound(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await logIn(page, "demo@floortest.test");
  // Seeded tracks have no artwork of their own, so this one shows its callout's.
  const link = "/api/collection-art/2";
  const picture = await sharp({ create: { width: 600, height: 600, channels: 3, background: "#5f3a4b" } }).png().toBuffer();
  const added = await page.request.post(link, { multipart: { file: { name: "cover.png", mimeType: "image/png", buffer: picture } } });
  expect(added.ok(), await added.text()).toBe(true);
  try {
    await page.goto("/dashboard/collections/2");
    await playFirst(page);
    const opener = page.locator("[data-mini-player] [data-open-player]");
    const width = (shown: Locator) => shown.evaluate((el: HTMLImageElement) => (el.complete ? el.naturalWidth : 0));
    const inBar = opener.locator("[data-player-cover]");
    const inFull = player(page).locator("[data-player-cover]");
    await expect(inBar).toHaveAttribute("src", new RegExp(`^${link}\\?v=[^&]+&size=thumb$`));
    await expect.poll(() => width(inBar)).toBe(192);
    expect(await width(inFull), "a closed player fetches no full picture").toBe(0);
    await opener.click();
    await expect(inFull).toHaveAttribute("src", new RegExp(`^${link}\\?v=[^&]+$`));
    await expect.poll(() => width(inFull)).toBe(600);
  } finally {
    // The other tests expect the callout without a picture.
    expect((await page.request.delete(link)).ok()).toBe(true);
  }
});
