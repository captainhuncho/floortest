import type { Locator, Page } from "@playwright/test";
import { expect, hydrated, logIn, test, wav } from "./fixtures";
import { LINKS } from "./link-pages-data";

/**
 * The cookie card (owner, 20 Dec, board #639): small, bottom right, and nothing on the page stays under it. The old bar
 * hid "Email me my link" on a phone, and the links at the foot of the sign-in page could not be reached.
 */
test.beforeEach(async ({ page }) => {
  // The fixtures save "Not now" so the card stays out of the way; these tests need it showing.
  await page.context().clearCookies({ name: "ft_consent" });
  await page.context().clearCookies({ name: "ft_consent_floor" });
});

const PHONE = { width: 390, height: 844 };
const LAPTOP = { width: 1440, height: 900 };

const cardOf = (page: Page) => page.locator("[data-cookie-card]");
const box = async (target: Locator) => (await target.boundingBox())!;

/** The middle and the four corners (6px in, past any rounding) of `target` belong to it: nothing is drawn over them. */
const uncovered = (target: Locator) =>
  target.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const spots = [[r.x + r.width / 2, r.y + r.height / 2], [r.left + 6, r.top + 6], [r.right - 6, r.top + 6], [r.left + 6, r.bottom - 6], [r.right - 6, r.bottom - 6]];
    return spots.every(([x, y]) => {
      // The round Next.js badge is drawn only in development, over the bottom left corner: nobody using the site has it.
      const top = document.elementsFromPoint(x, y).find((found) => found.localName !== "nextjs-portal");
      return !!top && (el.contains(top) || top.contains(el));
    });
  });
const toTheEnd = (page: Page) => page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));

for (const [name, size] of [["a phone", PHONE], ["a laptop", LAPTOP]] as const)
  test(`on ${name}, Cookie settings at the foot of the sign-in page can be reached and pressed while the card shows`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.goto("/login");
    await expect(cardOf(page)).toBeVisible();
    await toTheEnd(page);
    for (const link of ["Terms", "Privacy", "Cookies", "Cookie settings"])
      await expect.poll(() => uncovered(page.locator(".af-legal").getByRole("link", { name: link, exact: true })), link).toBe(true);
    await page.getByRole("link", { name: "Cookie settings", exact: true }).click();
    await expect(cardOf(page)).toBeFocused();
  });

test("on a laptop, the sign-in page's slide text and pause button are clear of the card", async ({ page }) => {
  await page.setViewportSize(LAPTOP);
  await page.goto("/login");
  const card = await box(cardOf(page));
  await expect(page.locator(".st-cap")).toBeVisible();
  for (const part of [page.locator(".st-cap"), page.locator(".st-pause")]) {
    if (!(await part.isVisible())) continue; // Reduced motion hides the pause button.
    const b = await box(part);
    expect(b.x + b.width <= card.x || b.y + b.height <= card.y).toBe(true);
  }
  // The links are beside the card here, so the page gets no extra room and doesn't scroll.
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(LAPTOP.height);
});

test("on a small laptop, the sign-in page's slide text waits for the answer, and the links are clear", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto("/login");
  await expect(cardOf(page)).toBeVisible();
  await expect(page.locator(".st-cap")).toBeHidden();
  await toTheEnd(page);
  for (const link of ["Terms", "Privacy", "Cookies", "Cookie settings"])
    await expect.poll(() => uncovered(page.locator(".af-legal").getByRole("link", { name: link, exact: true })), link).toBe(true);
  await page.getByRole("button", { name: "Not now" }).click();
  await expect(page.locator(".st-cap")).toBeVisible();
});

test("on a phone, Email me my link sits above the card, and drops back after the answer", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.goto("/sent");
  const button = page.getByRole("button", { name: "Email me my link" });
  await expect(cardOf(page)).toBeVisible();
  await expect.poll(() => uncovered(button)).toBe(true);
  const before = await box(button);
  expect(before.y + before.height).toBeLessThanOrEqual((await box(cardOf(page))).y);
  await page.getByRole("button", { name: "Not now" }).click();
  await expect(cardOf(page)).toHaveCount(0);
  await expect.poll(async () => (await box(button)).y).toBeGreaterThan(before.y + 80);
});

test("on a phone on its side, Email me my link is under the field, not pinned", async ({ page }) => {
  await page.setViewportSize({ width: 568, height: 320 });
  await page.goto("/sent");
  const button = page.getByRole("button", { name: "Email me my link" });
  await expect(cardOf(page)).toBeVisible();
  await expect(page.locator("[data-sent-bar]")).toHaveCSS("position", "static");
  await toTheEnd(page);
  await expect.poll(() => uncovered(button)).toBe(true);
});

test("on a phone, the send page's and the receipt's pinned buttons are above the card", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.goto(`/${LINKS.desk.handle}`);
  await expect(cardOf(page)).toBeVisible();
  await page.getByLabel("Choose WAV or MP3 files").setInputFiles({ name: "Artist - Clear Track (Original Mix).wav", mimeType: "audio/wav", buffer: wav() });
  const send = page.getByRole("button", { name: /^Send to / });
  await expect(send).toBeVisible({ timeout: 60_000 });
  await expect.poll(() => uncovered(send)).toBe(true);

  await page.goto(`/receipt/${LINKS.receiptToken}`);
  await expect(cardOf(page)).toBeVisible();
  await expect.poll(() => uncovered(page.getByRole("button", { name: "Show my details" }))).toBe(true);
});

test("on a phone, the home page's bottom bar waits for the answer", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.goto("/");
  await expect(cardOf(page)).toBeVisible();
  await expect(page.locator(".h1e-bar")).toHaveCSS("display", "none");
  await page.getByRole("button", { name: "Not now" }).click();
  await expect(page.locator(".h1e-bar")).toHaveCSS("display", "block");
});

test("signed in on a phone, the card is above the menu; on a laptop the end of the page scrolls clear of it", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await logIn(page, "demo@floortest.test");
  await page.goto("/dashboard/settings");
  await expect(cardOf(page)).toBeVisible();
  const card = await box(cardOf(page));
  expect(card.y + card.height).toBeLessThanOrEqual((await box(page.locator("[data-bottom-pair]"))).y);

  await page.setViewportSize(LAPTOP);
  const room = await page.locator("#main").evaluate((el) => parseFloat(getComputedStyle(el).paddingBottom));
  expect(room).toBeGreaterThan(LAPTOP.height - (await box(cardOf(page))).y);
});

test("signed in on a phone, the card waits behind a ··· menu and the notifications, then comes back unanswered", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await logIn(page, "demo@floortest.test");
  await page.goto("/dashboard/collections");
  const stillAsking = async () => {
    await expect.poll(() => uncovered(cardOf(page)), "the card is back in front").toBe(true);
    await expect(page.getByRole("button", { name: "Accept", exact: true })).toBeVisible();
    expect((await page.context().cookies()).filter((c) => c.name === "ft_consent"), "nothing was answered").toEqual([]);
  };
  await stillAsking();

  const more = page.getByRole("button", { name: "More for Villagers callout" });
  await hydrated(more);
  await more.click();
  const menu = page.getByRole("menu", { name: "Villagers callout" });
  const lastRow = menu.getByRole("menuitem").last();
  await expect(lastRow).toHaveText("Files only");
  await expect.poll(() => uncovered(lastRow)).toBe(true);
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await expect(menu).toHaveCount(0);
  await stillAsking();

  await page.getByRole("button", { name: /^Notifications/ }).click();
  const sheet = page.getByRole("dialog", { name: "Notifications" });
  const settings = sheet.getByRole("link", { name: "Notification settings" });
  await settings.scrollIntoViewIfNeeded();
  await expect.poll(() => uncovered(settings)).toBe(true);
  await settings.click({ trial: true });
  await sheet.getByRole("button", { name: "Done" }).click();
  await expect(sheet).toHaveCount(0);
  await stillAsking();
});

for (const [width, height, cardWidth, right] of [[320, 568, 296, 12], [390, 844, 366, 12], [568, 320, 336, 12], [768, 1024, 336, 16], [1440, 900, 336, 20]])
  test(`at ${width}x${height} the card is ${cardWidth}px wide, ${right}px in, with two equal buttons`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto("/privacy");
    const card = await box(cardOf(page));
    expect(Math.round(card.width)).toBe(cardWidth);
    expect(Math.round(width - card.x - card.width)).toBe(right);
    expect(Math.round(height - card.y - card.height)).toBe(right);
    const accept = await box(page.getByRole("button", { name: "Accept" }));
    const notNow = await box(page.getByRole("button", { name: "Not now" }));
    expect(accept.height).toBeGreaterThanOrEqual(44);
    expect([Math.round(notNow.width), notNow.height, notNow.y]).toEqual([Math.round(accept.width), accept.height, accept.y]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });

test("Cookie settings moves the focus to the card, and an answer moves it back", async ({ page }) => {
  await page.goto("/login");
  // A first visit leaves the focus alone.
  await expect(cardOf(page)).toBeVisible();
  await expect(cardOf(page)).not.toBeFocused();
  const notNow = page.getByRole("button", { name: "Not now" });
  await hydrated(notNow);
  await notNow.click();
  const settings = page.getByRole("link", { name: "Cookie settings", exact: true });
  await settings.focus();
  await page.keyboard.press("Enter");
  await expect(cardOf(page)).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(cardOf(page).getByRole("link", { name: "Cookie Policy" })).toBeFocused();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(settings).toBeFocused();
});
