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

/** A kept track goes back to Needs review, as the other tests expect it. */
const putBack = async (page: Page, track: string) => {
  await page.goto(`/dashboard/review?view=list&s=kept&t=${track}`);
  const more = page.locator(`[data-row="${track}"]`).getByRole("button", { name: /^More for / });
  await hydrated(more);
  await more.click();
  await page.getByRole("menuitem", { name: "Back to Needs review" }).click();
  await expect(toasts(page, "is back in Needs review")).toBeVisible();
};

/** The one track the panel, its row and the player are all on. */
const playing = async (page: Page, track: string) => {
  const row = page.locator(`[data-row="${track}"]`);
  await expect(row).toHaveAttribute("aria-current", "true");
  await expect(row.getByRole("button", { name: /^Pause / })).toBeVisible();
  await expect(page.getByRole("complementary", { name: "Playing" })).toContainText("Playing");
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

/** Takes the last answer back, by its key or by the button on its message. The message goes either way. */
const UNDO = {
  U: (page: Page) => page.keyboard.press("u"),
  "the Undo button": (page: Page) => toasts(page, ": Kept").last().getByRole("button", { name: /^Undo/ }).click(),
};
const takeBack = async (page: Page, by: keyof typeof UNDO) => {
  await expect(toasts(page, ": Kept")).toBeVisible();
  const press = page.waitForRequest((r) => r.method() === "POST" && PRESSES.test(r.url()));
  await UNDO[by](page);
  await expect(toasts(page, ": Kept")).toHaveCount(0);
  // Answered, or dropped: a test never ends with its Undo still on the way.
  await (await press).response();
};
const nothingPlays = (page: Page) => expect(page.getByRole("button", { name: /^Pause / }).filter({ visible: true })).toHaveCount(0);

for (const by of ["U", "the Undo button"] as const) test(`${by}: an Undo that can't be saved puts the decision back and never says Undone`, async ({ page }) => {
  const { row, first, second } = await openQueue(page);
  await row(first).getByRole("button", { name: /^Play / }).click();
  await page.keyboard.press("k");
  await expect(row(first)).toHaveCount(0);
  await expect(toasts(page, ": Kept")).toBeVisible();
  await drop(page);
  await takeBack(page, by);
  await expect(toasts(page, "Nothing changed. Try again.")).toBeVisible();
  await expect(toasts(page, "Undone")).toHaveCount(0);
  await expect(row(first)).toHaveCount(0);
  // The panel and the music are on the track that followed, as before the Undo.
  await expect(row(second)).toHaveAttribute("aria-current", "true");
  await expect(row(second).getByRole("button", { name: /^Pause / })).toBeVisible();

  // Back as it was for the other tests.
  await page.unroute(PRESSES);
  await putBack(page, first);
});

for (const by of ["U", "the Undo button"] as const) {
  test(`laptop, ${by}: the panel, the keys and the music come back together`, async ({ page }) => {
    const { row, first, second } = await openQueue(page);
    await row(first).getByRole("button", { name: /^Play / }).focus();
    await page.keyboard.press("Enter");
    await playing(page, first);
    await page.keyboard.press("k");
    await playing(page, second);
    await takeBack(page, by);
    await playing(page, first);

    // K then answers the track that plays, not the one after it.
    await page.keyboard.press("k");
    await expect(row(first)).toHaveCount(0);
    await playing(page, second);

    // Paused, an Undo brings back the panel and starts nothing.
    await expect(toasts(page, ": Kept")).toBeVisible();
    await page.getByRole("region", { name: "Now playing" }).filter({ visible: true }).getByRole("button", { name: /^Pause / }).click();
    await nothingPlays(page);
    await takeBack(page, by);
    await expect(row(first)).toHaveAttribute("aria-current", "true");
    await nothingPlays(page);
  });

  for (const size of [{ width: 390, height: 844 }, { width: 320, height: 568 }]) {
    test(`phone ${size.width}, ${by}: the card, the round buttons and the music come back together, or stay when it can't be saved`, async ({ page }) => {
      test.setTimeout(120_000);
      const { row, first } = await openQueue(page);
      const listed = await row(first).innerText();
      await page.setViewportSize(size);
      await page.goto("/dashboard/review?view=queue");
      const card = page.locator("[data-hero-card]");
      const title = card.getByRole("heading", { level: 2 });
      const play = card.locator("[data-card-play]");
      const keep = page.getByRole("group", { name: "Decision" }).getByRole("button", { name: "Keep", exact: true });
      /** The card shows this track and its button says whether it is the one that plays. */
      const onCard = async (track: string, press: "Pause" | "Play") => {
        await expect(title).toHaveText(track);
        await expect(play).toHaveAccessibleName(`${press} ${track}`);
      };
      await hydrated(play);
      const one = await title.innerText();
      expect(listed, "the card starts with the list's first track").toContain(one);

      await play.click();
      await onCard(one, "Pause");
      await keep.click();
      await expect(title).not.toHaveText(one);
      const two = await title.innerText();
      await onCard(two, "Pause");
      await takeBack(page, by);
      await onCard(one, "Pause");

      // Keep then answers the track that plays, not the one after it.
      await keep.click();
      await onCard(two, "Pause");
      await expect(toasts(page, `${one}: Kept`)).toBeVisible();

      // Paused, an Undo brings back the card and starts nothing. By key: the message lies over the artwork.
      await play.press("Enter");
      await onCard(two, "Play");
      await takeBack(page, by);
      await onCard(one, "Play");
      await nothingPlays(page);

      // Refused: the card and the music are on the track that followed, as before the Undo.
      await play.press("Enter");
      await onCard(one, "Pause");
      await keep.click();
      await onCard(two, "Pause");
      await expect(toasts(page, ": Kept")).toBeVisible();
      await drop(page);
      await takeBack(page, by);
      await expect(toasts(page, "Nothing changed. Try again.")).toBeVisible();
      await onCard(two, "Pause");

      await page.unroute(PRESSES);
      await page.setViewportSize({ width: 1440, height: 900 });
      await putBack(page, first);
    });
  }
}

test("Undo of an answer given from another row's menu keeps the panel with the track that plays", async ({ page }) => {
  const { row, first, second } = await openQueue(page);
  await row(first).getByRole("button", { name: /^Play / }).click();
  await playing(page, first);
  await row(second).getByRole("button", { name: /^More for / }).click();
  await page.getByRole("menuitem", { name: /^Keep/ }).click();
  await expect(row(second)).toHaveCount(0);
  await takeBack(page, "U");
  await expect(row(second)).toBeVisible();
  await playing(page, first);
});

test("Undo leaves the panel and the music on another track the listener has put on since", async ({ page }) => {
  const { rows, row, first, second } = await openQueue(page);
  const third = (await rows.nth(2).getAttribute("data-row"))!;
  await row(first).getByRole("button", { name: /^Play / }).click();
  await playing(page, first);
  await page.keyboard.press("k");
  await playing(page, second);
  await expect(toasts(page, ": Kept")).toBeVisible();
  await row(third).getByRole("button", { name: /^Play / }).click();
  await playing(page, third);
  await page.keyboard.press("u");
  await expect(row(first)).toBeVisible();
  await expect(toasts(page, "Undone")).toBeVisible();
  await playing(page, third);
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
