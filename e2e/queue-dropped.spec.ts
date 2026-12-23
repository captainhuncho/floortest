import type { Page } from "@playwright/test";
import { expect, hydrated, logIn, test } from "./fixtures";

/**
 * When the server says no or the connection drops, the Review Queue and a callout's list put things back, say so and
 * keep what was typed. Presses reach the server as POSTs to the page's own address, so stopping those is the drop.
 */
const PRESSES = /\/dashboard\/(review|collections\/2)(\?|$)/;
const drop = (page: Page) => page.route(PRESSES, (r) => (r.request().method() === "POST" ? r.abort() : r.continue()));
const UNSURE = "We couldn't confirm your reply was sent. Check the conversation before sending it again.";
const toasts = (page: Page, text: string) => page.locator("[data-toast]").filter({ hasText: text });

const openQueue = async (page: Page) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await logIn(page, "demo@floortest.test");
  await page.goto("/dashboard/review?view=list");
  const rows = page.locator("[data-row]");
  await hydrated(rows.first().getByRole("button", { name: /^Play / }));
  const id = async (n: number) => (await rows.nth(n).getAttribute("data-row"))!;
  return { rows, row: (track: string) => page.locator(`[data-row="${track}"]`), first: await id(0), second: await id(1) };
};

test("an answer that can't be saved brings its track back, with its panel", async ({ page }) => {
  const { row, first } = await openQueue(page);
  await row(first).getByRole("button", { name: /^Play / }).click();
  const pause = row(first).getByRole("button", { name: /^Pause / });
  await expect(pause).toBeVisible();
  await drop(page);
  await page.keyboard.press("k");
  await expect(toasts(page, "Nothing changed. Try again.")).toBeVisible();
  await expect(row(first)).toBeVisible();
  await expect(row(first)).toHaveAttribute("aria-current", "true");
  await expect(pause).toBeVisible();
  await expect(page.locator("[data-player-bar] [data-heart]")).toHaveAttribute("aria-pressed", "false");
});

test("an Undo that can't be saved puts the decision back and never says Undone", async ({ page }) => {
  const { row, first } = await openQueue(page);
  await row(first).getByRole("button", { name: /^Play / }).click();
  await page.keyboard.press("k");
  await expect(row(first)).toHaveCount(0);
  await expect(toasts(page, ": Kept")).toBeVisible();
  await drop(page);
  await page.keyboard.press("u");
  await expect(toasts(page, "Nothing changed. Try again.")).toBeVisible();
  await expect(toasts(page, "Undone")).toHaveCount(0);
  await expect(row(first)).toHaveCount(0);

  // Back as it was for the other tests.
  await page.unroute(PRESSES);
  await page.goto(`/dashboard/review?view=list&s=kept&t=${first}`);
  await hydrated(row(first).getByRole("button", { name: /^More for / }));
  await row(first).getByRole("button", { name: /^More for / }).click();
  await page.getByRole("menuitem", { name: "Back to Needs review" }).click();
  await expect(toasts(page, "is back in Needs review")).toBeVisible();
});

test("a second quick answer stays while it is being saved, and the keyboard stays in the list", async ({ page }) => {
  const { row, first, second } = await openQueue(page);
  let presses = 0;
  let release = () => {};
  const held = new Promise<void>((done) => (release = done));
  await page.route(PRESSES, async (r) => {
    if (r.request().method() === "POST" && ++presses === 2) await held;
    await r.continue();
  });
  const play = row(first).getByRole("button", { name: /^Play / });
  await play.click();
  await page.keyboard.press("k");
  await expect(row(second).getByRole("button").first()).toBeFocused();
  await page.keyboard.press("k");
  // The first answer is saved and its fresh list has arrived once the second one's save is on its way.
  await expect.poll(() => presses).toBe(2);
  await expect(row(second)).toHaveCount(0);
  await page.waitForTimeout(500);
  await expect(row(second)).toHaveCount(0);
  release();
  const kept = toasts(page, ": Kept");
  await expect(kept).toHaveCount(2);
  for (const track of [second, first]) {
    await kept.last().getByRole("button", { name: /^Undo/ }).click();
    await expect(row(track)).toBeVisible();
  }
});

test("a reply whose connection drops keeps its words and says so, in the Queue and on a callout's page", async ({ page }) => {
  const { row, first } = await openQueue(page);
  const words = "Love the bassline";
  await row(first).getByRole("button", { name: /^More for / }).click();
  await page.getByRole("menuitem", { name: /^Reply to / }).click();
  const panel = page.getByRole("dialog", { name: /^Reply to / });
  await panel.getByRole("textbox", { name: /^Your reply to / }).fill(words);
  await drop(page);
  await panel.getByRole("button", { name: "Send reply" }).click();
  await expect(panel.getByRole("alert")).toHaveText(UNSURE);
  await expect(panel.getByRole("textbox", { name: /^Your reply to / })).toHaveValue(words);

  await page.goto("/dashboard/collections/2");
  const more = page.getByRole("list", { name: "Review Queue" }).getByRole("button", { name: /^More for / }).first();
  await hydrated(more);
  await more.click();
  await page.getByRole("menuitem", { name: /^Reply to / }).click();
  const box = page.locator("[data-row] textarea");
  await box.fill(words);
  await page.getByRole("button", { name: "Send reply" }).click();
  await expect(toasts(page, UNSURE)).toBeVisible();
  await expect(box).toHaveValue(words);
});

test("a report that can't be sent keeps its note", async ({ page }) => {
  const { row, first } = await openQueue(page);
  await row(first).getByRole("button", { name: /^More for / }).click();
  await page.getByRole("menuitem", { name: "Report", exact: true }).click();
  const report = page.getByRole("dialog", { name: "Report this track" });
  const note = report.getByLabel("Anything we should know (optional)");
  await note.fill("Half a report");
  await report.getByText("Something else").click();
  await drop(page);
  await report.getByRole("button", { name: "Send report" }).click();
  await expect(report.getByRole("alert")).toHaveText("That didn't go through. Check your connection and try again.");
  await expect(note).toHaveValue("Half a report");
  await expect(report.getByRole("radio", { name: "Something else" })).toBeChecked();
});
