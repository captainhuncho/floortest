import type { Locator } from "@playwright/test";
import { expect, hydrated, logIn, test } from "./fixtures";

/**
 * A message shown while a pop-up is open is drawn inside it, in its own room under the title (globals.css
 * data-dialog-toasts): on a small phone, a phone held sideways or a low window, the title, the close button and the
 * buttons at the end stay clear, and the close button takes the tap while the message is still showing. The full player
 * has its own place for them, over the cover and under Close (data-player-toasts).
 */
const LAPTOP = { width: 1440, height: 900 };
const SMALL = [
  { width: 320, height: 568 },
  { width: 375, height: 667 },
  { width: 568, height: 320 },
  { width: 667, height: 375 },
  { width: 1024, height: 400 },
];

/** True when the two don't touch anywhere. */
const apart = async (one: Locator, other: Locator) => {
  const [a, b] = [await one.boundingBox(), await other.boundingBox()];
  if (!a || !b) return false;
  return a.y + a.height <= b.y || b.y + b.height <= a.y || a.x + a.width <= b.x || b.x + b.width <= a.x;
};
const clearOf = async (message: Locator, others: Locator[]) => {
  await expect(message).toBeInViewport();
  for (const other of others) await expect.poll(() => apart(message, other)).toBe(true);
};
/** One tap closes the window while the message is still up. */
const closeUnder = async (dialog: Locator, message: Locator) => {
  await expect(message).toBeVisible();
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await expect(dialog).toBeHidden();
};

test("a note that can't be saved says so clear of the title, Close and Save, at every size", async ({ page }) => {
  await logIn(page, "demo@floortest.test");
  const more = page.locator("[data-row]").first().getByRole("button", { name: /^More for / });
  await page.route(/\/dashboard\/review(\?|$)/, (r) => (r.request().method() === "POST" ? r.abort() : r.continue()));
  const dialog = page.getByRole("dialog", { name: "Add a note" });
  const message = dialog.locator("[data-toast]").filter({ hasText: "That didn't go through, so nothing changed." });
  for (const size of SMALL) {
    // Opened from the laptop's list, then the window shrinks around it: one way in for every size.
    await page.setViewportSize(LAPTOP);
    await page.goto("/dashboard/review?view=list");
    await hydrated(more);
    await more.click();
    await page.getByRole("menuitem", { name: "Add a note" }).click();
    await page.setViewportSize(size);
    await dialog.getByRole("textbox", { name: "Add a note" }).fill("Half a note");
    const save = dialog.getByRole("button", { name: "Save" });
    await save.click();
    await clearOf(message, [dialog.getByRole("heading", { name: "Add a note" }), dialog.getByRole("button", { name: "Close", exact: true }), save]);
    await closeUnder(dialog, message);
  }
});

test("the Reply window reaches both sides of a phone, and is a centred box from 640px", async ({ page }) => {
  await logIn(page, "demo@floortest.test");
  for (const width of [320, 375, 430, 639, 640]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/dashboard/review?view=queue");
    const more = page.locator("[data-hero-card]").getByRole("button", { name: /^More for / });
    await hydrated(more);
    await more.click();
    await page.getByRole("menuitem", { name: /^Reply to / }).click();
    const dialog = page.getByRole("dialog", { name: /^Reply to / });
    const sides = () => dialog.evaluate((el) => [el.getBoundingClientRect().left, innerWidth - el.getBoundingClientRect().right].map(Math.round));
    await expect.poll(sides, { message: `at ${width}` }).toEqual(width < 640 ? [0, 0] : [32, 32]);
  }
});

test("Share as a card says a link was copied, or wasn't, inside its own window and clear of its buttons", async ({ page }) => {
  await logIn(page, "demo@floortest.test");
  for (const [i, size] of SMALL.entries()) {
    await page.setViewportSize(size);
    await page.goto("/dashboard/floor");
    const share = page.getByRole("button", { name: "Share link", exact: true });
    await hydrated(share);
    // The clipboard says yes and no in turn: the test browser's own answer depends on its permissions.
    const works = i % 2 === 0;
    await page.evaluate((ok) => {
      Object.defineProperty(navigator.clipboard, "writeText", { configurable: true, value: () => (ok ? Promise.resolve() : Promise.reject(new Error("no"))) });
    }, works);
    await share.click();
    const dialog = page.getByRole("dialog", { name: /^Share / });
    const copy = dialog.getByRole("button", { name: "Copy link" });
    await copy.click();
    const message = dialog.locator("[data-toast]").filter({ hasText: works ? "Link copied." : "Couldn't copy. Try again." });
    await clearOf(message, [dialog.getByRole("heading", { name: /^Share / }), dialog.getByRole("button", { name: "Close", exact: true }), copy]);
    await closeUnder(dialog, message);
  }
});

test("in the full player a message is in view and clear of Close on a phone, upright and sideways", async ({ page }) => {
  await logIn(page, "demo@floortest.test");
  // Keep never reaches the server, so the track is still waiting for the next size and for other specs.
  await page.route(/\/dashboard\/review(\?|$)/, (r) => (r.request().method() === "POST" ? r.abort() : r.continue()));
  const full = page.locator("dialog[data-player-expanded]");
  const message = full.locator("[data-toast]").filter({ hasText: "Nothing changed. Try again." });
  for (const size of SMALL.filter((s) => s.width < 768)) {
    await page.setViewportSize(size);
    await page.goto("/dashboard/review");
    const play = page.locator('a[aria-label^="Play "], button[aria-label^="Play "]').locator("visible=true").first();
    await hydrated(play);
    await play.click();
    await page.locator("[data-mini-player] [data-open-player]").click();
    const keep = full.getByRole("button", { name: "Keep", exact: true });
    await keep.click();
    const shut = full.getByRole("button", { name: "Close player" });
    await clearOf(message, [shut, keep]);
    // Sideways, Close is scrolled away: it comes back into view, still clear, and takes the tap.
    await shut.scrollIntoViewIfNeeded();
    await clearOf(message, [shut]);
    await shut.click();
    await expect(full).toBeHidden();
  }
});
