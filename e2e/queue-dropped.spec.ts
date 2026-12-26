import type { Locator, Page, Request } from "@playwright/test";
import { expect, holdSound, hydrated, logIn, test } from "./fixtures";

/**
 * When the server says no or the connection drops, the Review Queue and a callout's list put things back, say so and
 * keep what was typed. Presses reach the server as POSTs to the page's own address, so stopping those is the drop.
 */
const PRESSES = /\/dashboard\/(review|collections\/2)(\?|$)/;
const drop = (page: Page) => page.route(PRESSES, (r) => (r.request().method() === "POST" ? r.abort() : r.continue()));
const UNSURE = "We couldn't confirm your reply was sent. Check the conversation before sending it again.";
const toasts = (page: Page, text: string) => page.locator("[data-toast]").filter({ hasText: text });
/** "Back Room: Kept" in the message box, or "Back Room kept" in the line over the phone's card. */
const keptMessage = (page: Page) => page.locator("[data-toast]").filter({ hasText: /: Kept|kept(Undo)?$/ });

const openQueue = async (page: Page) => {
  await holdSound(page);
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
  "the Undo button": (page: Page) => keptMessage(page).last().getByRole("button", { name: /^Undo/ }).click(),
};
const takeBack = async (page: Page, by: keyof typeof UNDO) => {
  await expect(keptMessage(page)).toBeVisible();
  const press = page.waitForRequest((r) => r.method() === "POST" && PRESSES.test(r.url()));
  await UNDO[by](page);
  await expect(keptMessage(page)).toHaveCount(0);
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
      await expect(keptMessage(page)).toBeVisible();

      // Paused, an Undo brings back the card and starts nothing. By key, so the pointer isn't on the message.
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
      await expect(keptMessage(page)).toBeVisible();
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

/** Keeps every press from reaching the server until `release` is called, which then lets them through or drops them. */
const hold = async (page: Page, then: "sent" | "dropped" = "sent") => {
  let release = () => {};
  const held = new Promise<void>((done) => (release = done));
  await page.route(PRESSES, async (r) => {
    const press = r.request().method() === "POST";
    if (press) await held;
    await (press && then === "dropped" ? r.abort() : r.continue());
  });
  return () => release();
};
const sent = (page: Page) => page.waitForRequest((r) => r.method() === "POST" && PRESSES.test(r.url()));
/** Presses U and waits until the server has been asked. */
const undoAsked = async (page: Page) => {
  await expect(toasts(page, ": Kept").first()).toBeVisible();
  const press = sent(page);
  await page.keyboard.press("u");
  return press;
};
const keepFromMenu = async (page: Page, track: string) => {
  await page.locator(`[data-row="${track}"]`).getByRole("button", { name: /^More for / }).click();
  await page.getByRole("menuitem", { name: /^Keep/ }).click();
  await expect(page.locator(`[data-row="${track}"]`)).toHaveCount(0);
};

test("laptop, a slow answer to Undo: the track, its place, the panel, the keys, the count and the music are back before it", async ({ page }) => {
  const { rows, row, first, second } = await openQueue(page);
  const waiting = page.getByRole("navigation", { name: "Status" }).getByRole("link", { name: /^Needs review/ });
  const count = await waiting.innerText();
  await row(first).getByRole("button", { name: /^Play / }).click();
  await playing(page, first);
  await page.keyboard.press("k");
  await playing(page, second);
  await expect(toasts(page, ": Kept")).toBeVisible();
  await expect(waiting).not.toHaveText(count);
  const release = await hold(page);
  await undoAsked(page);
  await playing(page, first);
  await expect(rows.first()).toHaveAttribute("data-row", first);
  await expect(waiting).toHaveText(count);
  await expect(toasts(page, "Undone")).toHaveCount(0);
  // Space is for the track that is back.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("Space");
  await nothingPlays(page);
  await expect(row(first)).toHaveAttribute("aria-current", "true");
  await page.keyboard.press("Space");
  await playing(page, first);
  release();
  await expect(toasts(page, "Undone")).toBeVisible();
  await playing(page, first);
  await expect(row(first)).toHaveCount(1);
  await expect(waiting).toHaveText(count);
});

test("laptop, Undo doesn't wait for another track's answer that is still being saved", async ({ page }) => {
  const { rows, row, first, second } = await openQueue(page);
  const third = (await rows.nth(2).getAttribute("data-row"))!;
  await row(first).getByRole("button", { name: /^Play / }).click();
  await page.keyboard.press("k");
  await playing(page, second);
  await expect(toasts(page, ": Kept")).toBeVisible();
  const release = await hold(page);
  const press = sent(page);
  await page.keyboard.press("k");
  await press;
  await playing(page, third);
  await toasts(page, ": Kept").getByRole("button", { name: /^Undo/ }).click();
  await playing(page, first);
  await expect(row(second)).toHaveCount(0);
  // The first one's message has gone, so the next to show is the second one's.
  await expect(toasts(page, ": Kept")).toHaveCount(0);
  release();
  await expect(toasts(page, ": Kept")).toBeVisible();
  await expect(row(second)).toHaveCount(0);
  await playing(page, first);
  await page.unroute(PRESSES);
  await takeBack(page, "U");
  // The first Undo was the button's, which says nothing: this is the second one, saved.
  await expect(toasts(page, "Undone")).toBeVisible();
  await playing(page, second);
});

test("laptop, while Undo is on its way: a pause, another track or a new answer wins", async ({ page }) => {
  test.setTimeout(120_000);
  const { rows, row, first, second } = await openQueue(page);
  const third = (await rows.nth(2).getAttribute("data-row"))!;
  const undoSlowly = async (then: "sent" | "dropped" = "sent") => {
    await row(first).getByRole("button", { name: /^(Play|Pause) / }).click();
    await playing(page, first);
    await page.keyboard.press("k");
    await playing(page, second);
    await expect(toasts(page, ": Kept")).toBeVisible();
    const release = await hold(page, then);
    const press = await undoAsked(page);
    await playing(page, first);
    return async () => {
      release();
      await press.response();
      await page.waitForTimeout(500);
      await page.unroute(PRESSES);
    };
  };

  // Paused: it stays paused, on the track brought back.
  let release = await undoSlowly();
  await row(first).getByRole("button", { name: /^Pause / }).click();
  await nothingPlays(page);
  await release();
  await expect(row(first)).toHaveAttribute("aria-current", "true");
  await nothingPlays(page);

  // Another track put on: it plays on, with its panel.
  release = await undoSlowly();
  await row(third).getByRole("button", { name: /^Play / }).click();
  await playing(page, third);
  await release();
  await expect(row(first)).toBeVisible();
  await playing(page, third);

  // The same track kept again: it leaves again, and that answer stands.
  release = await undoSlowly();
  await page.keyboard.press("k");
  await expect(row(first)).toHaveCount(0);
  await playing(page, second);
  await release();
  await expect(toasts(page, ": Kept")).toBeVisible();
  await expect(row(first)).toHaveCount(0);
  await playing(page, second);
  await undoAsked(page);
  await playing(page, first);
  await expect(toasts(page, "Undone").last()).toBeVisible();

  // Refused after another track was put on: the track leaves, and theirs plays on.
  await row(first).getByRole("button", { name: /^Pause / }).click();
  release = await undoSlowly("dropped");
  await row(third).getByRole("button", { name: /^Play / }).click();
  await playing(page, third);
  await release();
  await expect(toasts(page, "Nothing changed. Try again.")).toBeVisible();
  await expect(row(first)).toHaveCount(0);
  await playing(page, third);

  // Refused after a pause: the panel goes back and nothing starts.
  await putBack(page, first);
  await page.goto("/dashboard/review?view=list");
  await hydrated(row(first).getByRole("button", { name: /^Play / }));
  release = await undoSlowly("dropped");
  await row(first).getByRole("button", { name: /^Pause / }).click();
  await nothingPlays(page);
  await release();
  await expect(row(first)).toHaveCount(0);
  await expect(row(second)).toHaveAttribute("aria-current", "true");
  await nothingPlays(page);
  await putBack(page, first);
});

test("a track put on while another is still starting: the player never says it stopped", async ({ page }) => {
  const { rows, row, first, second } = await openQueue(page);
  const third = (await rows.nth(2).getAttribute("data-row"))!;
  await row(first).getByRole("button", { name: /^Play / }).click();
  await playing(page, first);
  // The second one's sound never arrives.
  await page.route(`**/api/tracks/${second}/audio*`, () => {});
  await page.evaluate(() => {
    const seen: string[] = [];
    (window as unknown as { stops: string[] }).stops = seen;
    const look = () => {
      const stopped = document.querySelector('[data-player-bar] :is(button[aria-label^="Play "], button[aria-label^="Replay "], button[aria-label="Try again"])');
      if (stopped) seen.push(stopped.getAttribute("aria-label")!);
    };
    new MutationObserver(look).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["aria-label"] });
  });
  await row(second).getByRole("button", { name: /^Play / }).click();
  await playing(page, second);
  await row(third).getByRole("button", { name: /^Play / }).click();
  await playing(page, third);
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => (window as unknown as { stops: string[] }).stops)).toEqual([]);
});

test("two Undos refused one after the other: the panel and the music go back to where they were", async ({ page }) => {
  const { rows, row, first, second } = await openQueue(page);
  const third = (await rows.nth(2).getAttribute("data-row"))!;
  await row(first).getByRole("button", { name: /^Play / }).click();
  await page.keyboard.press("k");
  await playing(page, second);
  await expect(toasts(page, ": Kept")).toHaveCount(1);
  await page.keyboard.press("k");
  await playing(page, third);
  await expect(toasts(page, ": Kept")).toHaveCount(2);
  const release = await hold(page, "dropped");
  await toasts(page, ": Kept").last().getByRole("button", { name: /^Undo/ }).click();
  await playing(page, second);
  await expect(toasts(page, ": Kept")).toHaveCount(1);
  await toasts(page, ": Kept").getByRole("button", { name: /^Undo/ }).click();
  await playing(page, first);
  release();
  await expect(toasts(page, "Nothing changed. Try again.")).toHaveCount(2);
  await expect(row(first)).toHaveCount(0);
  await expect(row(second)).toHaveCount(0);
  await playing(page, third);
  await expect(toasts(page, "Undone")).toHaveCount(0);
  await page.unroute(PRESSES);
  await putBack(page, second);
  await putBack(page, first);
});

test("Undo on an older message leaves U to the newest one", async ({ page }) => {
  const { row, first, second } = await openQueue(page);
  await row(first).getByRole("button", { name: /^Play / }).click();
  const kept = toasts(page, ": Kept");
  await page.keyboard.press("k");
  await expect(kept).toHaveCount(1);
  await expect(row(second)).toHaveAttribute("aria-current", "true");
  await page.keyboard.press("k");
  await expect(kept).toHaveCount(2);
  let press = page.waitForRequest(answer);
  await kept.first().getByRole("button", { name: /^Undo/ }).click();
  await expect(row(first)).toBeVisible();
  await (await press).response();
  await expect(kept).toHaveCount(1);
  await expect(row(second)).toHaveCount(0);
  press = page.waitForRequest(answer);
  await page.keyboard.press("u");
  await expect(row(second)).toBeVisible();
  await expect(toasts(page, "Undone")).toBeVisible();
  expect((await (await press).response())?.ok()).toBe(true);
});

for (const { key, saved } of [{ key: "k", saved: true }, { key: "x", saved: true }, { key: "k", saved: false }])
  test(`U while ${key.toUpperCase()} is still being saved takes that answer back, not the one before (${saved ? "saved" : "refused"})`, async ({ page }) => {
    const { rows, row, first, second } = await openQueue(page);
    const third = (await rows.nth(2).getAttribute("data-row"))!;
    await row(first).getByRole("button", { name: /^Play / }).click();
    await page.keyboard.press("k");
    await playing(page, second);
    await expect(toasts(page, ": Kept")).toBeVisible();
    let release = () => {};
    const held = new Promise<void>((done) => (release = done));
    let asked = 0;
    await page.route(PRESSES, async (r) => {
      if (!answer(r.request())) return r.continue();
      if (++asked > 1) return r.continue();
      await held;
      return saved ? r.continue() : r.abort();
    });
    await page.keyboard.press(key);
    await expect.poll(() => asked).toBe(1);
    await playing(page, third);
    await page.keyboard.press("u");
    // Back on the press, while its own answer is still held. The one before stays kept.
    await playing(page, second);
    await expect(row(first)).toHaveCount(0);
    expect(asked).toBe(1);
    release();
    await expect(toasts(page, saved ? "Undone" : "Nothing changed. Try again.")).toBeVisible();
    await expect(toasts(page, saved ? "Nothing changed. Try again." : "Undone")).toHaveCount(0);
    await playing(page, second);
    await expect(row(first)).toHaveCount(0);
    expect(asked).toBe(saved ? 2 : 1);
    await page.unroute(PRESSES);
    // The server agrees: the second waits again and the first is still kept.
    await page.reload();
    await expect(row(second)).toBeVisible();
    await expect(row(first)).toHaveCount(0);
    await putBack(page, first);
  });

test("K then U three times, faster than the saves: the track ends up waiting, and the one before stays kept", async ({ page }) => {
  const { row, first, second } = await openQueue(page);
  await row(first).getByRole("button", { name: /^Play / }).click();
  await page.keyboard.press("k");
  await playing(page, second);
  await expect(toasts(page, ": Kept")).toBeVisible();
  let asked = 0;
  let answered = 0;
  const kept: string[] = [];
  let pressed = () => {};
  const held = new Promise<void>((done) => (pressed = done));
  await page.route(PRESSES, async (r) => {
    if (!answer(r.request())) return r.continue();
    asked++;
    if (r.request().postData()!.endsWith(',"kept"]')) kept.push(r.request().postData()!);
    // Nothing is answered until all six presses are done; then each save takes its time.
    await held;
    await new Promise((done) => setTimeout(done, 400));
    await r.continue();
  });
  page.on("response", (r) => void (answer(r.request()) && answered++));
  for (let n = 0; n < 3; n++) {
    await page.keyboard.press("k");
    await page.keyboard.press("u");
  }
  // All six presses came before the first answer.
  expect(answered).toBe(0);
  pressed();
  await playing(page, second);
  await expect.poll(() => answered, { timeout: 20_000 }).toBe(6);
  await expect(toasts(page, "Undone")).toBeVisible();
  await expect(toasts(page, "Nothing changed. Try again.")).toHaveCount(0);
  await playing(page, second);
  await expect(row(first)).toHaveCount(0);
  expect(asked).toBe(6);
  // Every K was for the track the Undo before it brought back.
  expect(kept).toEqual(Array(3).fill(`[${second},"kept"]`));
  await page.unroute(PRESSES);
  // The server agrees.
  await page.reload();
  await expect(row(second)).toBeVisible();
  await expect(row(first)).toHaveCount(0);
  await putBack(page, first);
});

test("K straight after U, before the page has had a moment to catch up: it answers the track the Undo brought back", async ({ page }) => {
  const { row, first, second } = await openQueue(page);
  await row(first).getByRole("button", { name: /^Play / }).click();
  await playing(page, first);
  const kept: string[] = [];
  let answered = 0;
  page.on("response", (r) => {
    if (!answer(r.request())) return;
    answered++;
    if (r.request().postData()!.endsWith(',"kept"]')) kept.push(r.request().postData()!);
  });
  // Three keys in one task: only what React does at once for a key press happens between them.
  await page.evaluate(async () => {
    for (const key of ["k", "u", "k"]) {
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
      await null;
    }
  });
  await expect.poll(() => answered, { timeout: 20_000 }).toBe(3);
  expect(kept).toEqual(Array(2).fill(`[${first},"kept"]`));
  await playing(page, second);
  await expect(row(first)).toHaveCount(0);
  await putBack(page, first);
});

for (const last of ["Back to Needs review", "the player's heart"] as const)
  test(`All tab, Keep, then Not for me, then ${last} while the first is still being saved: the last one stands`, async ({ page }) => {
    const { row, first } = await openQueue(page);
    await page.goto("/dashboard/review?view=list&s=all");
    const play = row(first).getByRole("button", { name: /^Play / });
    await hydrated(play);
    await play.click();
    // Paused, so the player stays on this track whatever its menu answers.
    await row(first).getByRole("button", { name: /^Pause / }).click();
    await expect(play).toBeVisible();
    const choose = async (name: string) => {
      await row(first).getByRole("button", { name: /^More for / }).click();
      await page.getByRole("menuitem", { name, exact: true }).click();
    };
    const heart = page.locator("[data-player-bar] [data-heart]");
    let asked = 0;
    let saved = 0;
    let release = () => {};
    const held = new Promise<void>((done) => (release = done));
    await page.route(PRESSES, async (r) => {
      if (!answer(r.request())) return r.continue();
      asked++;
      await held;
      await r.continue();
    });
    page.on("response", (r) => void (answer(r.request()) && saved++));
    await choose("Keep");
    await choose("Not for me");
    if (last === "the player's heart") await heart.click();
    else await choose(last);
    const kept = String(last === "the player's heart");
    await expect(heart).toHaveAttribute("aria-pressed", kept);
    expect(saved).toBe(0);
    release();
    await expect.poll(() => saved, { timeout: 20_000 }).toBe(3);
    expect(asked).toBe(3);
    await expect(toasts(page, last === "the player's heart" ? "added to Prepare for set" : "is back in Needs review")).toBeVisible();
    await expect(toasts(page, "Nothing changed. Try again.")).toHaveCount(0);
    await expect(heart).toHaveAttribute("aria-pressed", kept);
    // On screen, the answer is the one the menu leaves out.
    await row(first).getByRole("button", { name: /^More for / }).click();
    await expect(page.getByRole("menuitem", { name: "Not for me", exact: true })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "Keep", exact: true })).toHaveCount(kept === "true" ? 0 : 1);
    await page.unroute(PRESSES);
    // The server agrees.
    await page.goto(`/dashboard/review?view=list&s=${kept === "true" ? "kept" : "review"}`);
    await expect(row(first)).toBeVisible();
    if (kept === "true") await putBack(page, first);
  });

test("All tab: once a track has a newer answer, its earlier messages go; another track's stay", async ({ page }) => {
  const { first, second } = await openQueue(page);
  await page.goto("/dashboard/review?view=list&s=all");
  const row = (track: string) => page.locator(`[data-row="${track}"]`);
  const kept = toasts(page, ": Kept");
  const passed = toasts(page, ": Not for me");
  const failed = toasts(page, "Nothing changed. Try again.");
  const open = async (track: string) => {
    // An Undo or a refused answer has brought it back already, playing.
    if ((await row(track).getAttribute("aria-current")) !== "true") await row(track).getByRole("button", { name: /^Play / }).click();
    await playing(page, track);
  };
  await hydrated(row(first).getByRole("button", { name: /^Play / }));
  await open(second);
  await page.keyboard.press("k");
  await expect(kept).toHaveCount(1);

  // K, X, U on one track: no message is left that offers a dead Undo.
  await open(first);
  await page.keyboard.press("k");
  await expect(kept).toHaveCount(2);
  await open(first);
  await page.keyboard.press("x");
  await expect(passed).toHaveCount(1);
  await expect(kept).toHaveCount(1);
  await page.keyboard.press("u");
  await expect(toasts(page, "Undone")).toBeVisible();
  await expect(passed).toHaveCount(0);
  await expect(kept).toHaveCount(1);
  await playing(page, first);

  // Refused twice: one message. Then saved: it goes.
  await drop(page);
  for (let n = 0; n < 2; n++) {
    await open(first);
    const press = page.waitForRequest(answer);
    await page.keyboard.press("x");
    await (await press).response();
    await expect(failed).toHaveCount(1);
    await playing(page, first);
  }
  await page.unroute(PRESSES);
  await open(first);
  await page.keyboard.press("x");
  await expect(passed).toHaveCount(1);
  await expect(failed).toHaveCount(0);
  const undo = page.waitForRequest(answer);
  await page.keyboard.press("u");
  await expect(passed).toHaveCount(0);
  // Both are Kept again once this Undo is in.
  await (await undo).response();
  await putBack(page, second);
  await putBack(page, first);
});

test("laptop, a slow answer that is then refused: the music is with the panel before and after", async ({ page }) => {
  const { row, first, second } = await openQueue(page);
  let refuse = () => {};
  const held = new Promise<void>((done) => (refuse = done));
  await page.route(PRESSES, async (r) => {
    if (r.request().method() !== "POST") return r.continue();
    await held;
    await r.abort();
  });
  await row(first).getByRole("button", { name: /^Play / }).click();
  await playing(page, first);
  await page.keyboard.press("k");
  await playing(page, second);
  await page.waitForTimeout(500);
  await playing(page, second);
  refuse();
  await expect(toasts(page, "Nothing changed. Try again.")).toBeVisible();
  await playing(page, first);
});

test("phone, a slow answer to Undo: the card, its count, its buttons and the music are back before it", async ({ page }) => {
  test.setTimeout(120_000);
  await openQueue(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/dashboard/review?view=queue");
  const card = page.locator("[data-hero-card]");
  const title = card.getByRole("heading", { level: 2 });
  const play = card.locator("[data-card-play]");
  const keep = page.getByRole("group", { name: "Decision" }).getByRole("button", { name: "Keep", exact: true });
  await hydrated(play);
  const one = await title.innerText();
  const waiting = page.locator("[data-waiting-line] > p");
  const count = await waiting.innerText();
  await play.click();
  await expect(play).toHaveAccessibleName(`Pause ${one}`);
  await keep.click();
  await expect(title).not.toHaveText(one);
  const two = await title.innerText();
  await expect(play).toHaveAccessibleName(`Pause ${two}`);
  await expect(keptMessage(page)).toBeVisible();
  await expect(waiting).not.toHaveText(count);
  const release = await hold(page);
  const press = sent(page);
  await keptMessage(page).getByRole("button", { name: /^Undo/ }).click();
  const asked = await press;
  await expect(title).toHaveText(one);
  await expect(play).toHaveAccessibleName(`Pause ${one}`);
  await expect(waiting).toHaveText(count);
  await expect(toasts(page, "Undone")).toHaveCount(0);
  release();
  await asked.response();
  // In the line the button says so too, once it is saved.
  await expect(toasts(page, "Undone")).toBeVisible();
  await expect(title).toHaveText(one);
  await expect(play).toHaveAccessibleName(`Pause ${one}`);
  await page.unroute(PRESSES);

  // Keep on the last card of the pile: the first comes up again, with the music.
  const last = page.getByRole("region", { name: "Up next" }).getByRole("button", { name: /^Play / }).last();
  await last.click();
  await expect(title).not.toHaveText(one);
  const end = await title.innerText();
  await expect(play).toHaveAccessibleName(`Pause ${end}`);
  await keep.click();
  await expect(title).toHaveText(one);
  await expect(play).toHaveAccessibleName(`Pause ${one}`);
  await takeBack(page, "the Undo button");
  await expect(play).toHaveAccessibleName(`Pause ${end}`);
});

test("Keep from another row's menu leaves the panel and the music alone; its Undo plays the track brought back", async ({ page }) => {
  const { row, first, second } = await openQueue(page);
  await row(first).getByRole("button", { name: /^Play / }).click();
  await playing(page, first);
  await keepFromMenu(page, second);
  await playing(page, first);
  await takeBack(page, "U");
  await playing(page, second);

  // K then answers the track that is open and plays, not the one answered from the menu.
  await keepFromMenu(page, first);
  await playing(page, second);
  await expect(toasts(page, ": Kept")).toBeVisible();
  await page.keyboard.press("k");
  await expect(row(second)).toHaveCount(0);
  await expect(toasts(page, ": Kept")).toHaveCount(2);
  for (const track of [second, first]) {
    await takeOne(page);
    await expect(row(track)).toBeVisible();
  }
});

/** Presses Undo on the newest message, twice as fast as a finger can: one Undo reaches the server. */
const takeOne = async (page: Page) => {
  let asked = 0;
  const count = (r: { method: () => string; url: () => string }) => void (r.method() === "POST" && PRESSES.test(r.url()) && asked++);
  page.on("request", count);
  const before = await toasts(page, ": Kept").count();
  const press = sent(page);
  await toasts(page, ": Kept").last().getByRole("button", { name: /^Undo/ }).evaluate((b: HTMLButtonElement) => (b.click(), b.click()));
  await (await press).response();
  await expect(toasts(page, ": Kept")).toHaveCount(before - 1);
  page.off("request", count);
  expect(asked).toBe(1);
};

test("Undo with music on plays the track brought back, even after another one was put on", async ({ page }) => {
  const { rows, row, first, second } = await openQueue(page);
  const third = (await rows.nth(2).getAttribute("data-row"))!;
  await row(first).getByRole("button", { name: /^Play / }).click();
  await playing(page, first);
  await page.keyboard.press("k");
  await playing(page, second);
  await expect(toasts(page, ": Kept")).toBeVisible();
  await row(third).getByRole("button", { name: /^Play / }).click();
  await playing(page, third);
  await takeBack(page, "U");
  await playing(page, first);
});

test("two answers and two Undos with music on: each track comes back playing, and what follows is never a decided one", async ({ page }) => {
  const { rows, row, first, second } = await openQueue(page);
  const third = (await rows.nth(2).getAttribute("data-row"))!;
  const following = page.locator("[data-player-bar]").getByRole("button", { name: "Next track" });
  await row(first).getByRole("button", { name: /^Play / }).click();
  await playing(page, first);
  await page.keyboard.press("k");
  await playing(page, second);
  await expect(toasts(page, ": Kept")).toHaveCount(1);
  await page.keyboard.press("k");
  await playing(page, third);
  await expect(toasts(page, ": Kept")).toHaveCount(2);
  await takeOne(page);
  await playing(page, second);
  await takeOne(page);
  await playing(page, first);
  // Next takes the same way through the list as the end of a track.
  await following.click();
  await playing(page, second);

  // One still decided: the music goes past it.
  await page.keyboard.press("k");
  await playing(page, third);
  await row(first).getByRole("button", { name: /^Play / }).click();
  await playing(page, first);
  await following.click();
  await playing(page, third);
  await expect(toasts(page, ": Kept").last()).toBeVisible();
  await takeOne(page);
  await playing(page, second);
});

/** Brings the playing track to its end, which `holdSound` otherwise keeps from coming. */
const endTrack = async (page: Page) => {
  const sound = () => (window as unknown as { sound: HTMLAudioElement }).sound;
  await page.waitForFunction(`(${sound})().readyState >= 1 && !(${sound})().paused`);
  await page.evaluate(`((a) => { a.loop = false; a.currentTime = a.duration - 0.1; })((${sound})())`);
};

test("a track kept from its own menu is left out when the playing one ends, and Undo puts it back", async ({ page }) => {
  const { rows, row, first, second } = await openQueue(page);
  const third = (await rows.nth(2).getAttribute("data-row"))!;
  await row(first).getByRole("button", { name: /^Play / }).click();
  await playing(page, first);
  // The answer is still on its way: the music already goes past the track.
  const release = await hold(page);
  await keepFromMenu(page, second);
  await endTrack(page);
  await playing(page, third);
  release();
  await expect(toasts(page, ": Kept")).toBeVisible();
  await page.unroute(PRESSES);
  await takeBack(page, "U");
  await playing(page, second);

  // Undone while nothing plays: it only opens, and is back in its place after the first.
  await row(first).getByRole("button", { name: /^Play / }).click();
  await playing(page, first);
  await keepFromMenu(page, second);
  await row(first).getByRole("button", { name: /^Pause / }).click();
  await nothingPlays(page);
  await takeBack(page, "U");
  await expect(row(second)).toHaveAttribute("aria-current", "true");
  await nothingPlays(page);
  await row(first).getByRole("button", { name: /^Play / }).click();
  await playing(page, first);
  await page.locator("[data-player-bar]").getByRole("button", { name: "Next track" }).click();
  await playing(page, second);
});

test("a track kept in Needs review stays out of the music after a look at Kept or All", async ({ page }) => {
  test.setTimeout(120_000);
  const { rows, row, first, second } = await openQueue(page);
  const tab = (name: string) => page.getByRole("navigation", { name: "Status" }).getByRole("link", { name: new RegExp(`^${name}`) });
  const next = page.locator("[data-player-bar]").getByRole("button", { name: "Next track" });
  const previous = page.locator("[data-player-bar]").getByRole("button", { name: "Previous track" });
  const needsReview = async (waiting: boolean) => {
    await tab("Needs review").click();
    await expect(page).not.toHaveURL(/[?&]s=(kept|all)/);
    await expect(row(first)).toBeVisible();
    await expect(row(second)).toHaveCount(waiting ? 1 : 0);
  };
  for (const other of ["Kept", "All"]) {
    await row(first).getByRole("button", { name: /^Play / }).click();
    await playing(page, first);
    const saved = sent(page);
    await keepFromMenu(page, second);
    await (await saved).response();
    await tab(other).click();
    await expect(row(second)).toBeVisible();
    await needsReview(false);
    // The whole list, to its end and back to its start: just the tracks still waiting, in their order. The kept one
    // could be anywhere in it, before the first or after the last.
    const waiting = await rows.evaluateAll((all) => all.map((r) => r.getAttribute("data-row")!));
    expect(waiting[0]).toBe(first);
    expect(waiting.length).toBeGreaterThan(1);
    for (const track of waiting.slice(1)) {
      await next.click();
      await playing(page, track);
    }
    await expect(next).toBeDisabled();
    for (const track of waiting.slice(0, -1).reverse()) {
      await previous.click();
      await playing(page, track);
    }
    await expect(previous).toBeDisabled();

    // Put back from the other tab while the list from Needs review plays, it follows the first again.
    await tab(other).click();
    await row(second).getByRole("button", { name: /^More for / }).click();
    // Its own answer: the message from the round before can still be up.
    const back = sent(page);
    await page.getByRole("menuitem", { name: "Back to Needs review" }).click();
    await (await back).response();
    await expect(toasts(page, "is back in Needs review").last()).toBeVisible();
    await needsReview(true);
    await next.click();
    await playing(page, second);
  }
});

test("a callout's page still plays on to a track that has been answered", async ({ page }) => {
  await holdSound(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await logIn(page, "demo@floortest.test");
  await page.goto("/dashboard/collections/2");
  const rows = page.getByRole("list", { name: "Review Queue" }).locator("[data-row]");
  await hydrated(rows.first().getByRole("button", { name: /^Play / }));
  await rows.first().getByRole("button", { name: /^Play / }).click();
  await expect(rows.first().getByRole("button", { name: /^Pause / })).toBeVisible();
  await rows.nth(1).getByRole("button", { name: /^More for / }).click();
  await page.getByRole("menuitem", { name: /^Keep/ }).click();
  const kept = toasts(page, "added to Prepare for set");
  await expect(kept).toBeVisible();
  await endTrack(page);
  await expect(rows.nth(1).getByRole("button", { name: /^Pause / })).toBeVisible();
  await expect(rows.nth(1)).toContainText("Kept");
  // The button takes its message away and says nothing more; only the U key says Undone.
  const press = page.waitForRequest((r) => r.method() === "POST" && PRESSES.test(r.url()));
  await kept.getByRole("button", { name: /^Undo/ }).click();
  await expect(kept).toHaveCount(0);
  await (await press).response();
  await expect(rows.nth(1).getByRole("button", { name: /^Pause .*, needs review$/ })).toBeVisible();
  await expect(rows.nth(1)).not.toContainText("Kept");
});

/** The phone's card, with the line over it. */
const openCard = async (page: Page, size: { width: number; height: number }) => {
  await openQueue(page);
  await page.setViewportSize(size);
  await page.goto("/dashboard/review?view=queue");
  const card = page.locator("[data-hero-card]");
  const play = card.locator("[data-card-play]");
  await hydrated(play);
  const line = page.locator("[data-waiting-line]");
  return {
    card,
    play,
    line,
    title: card.getByRole("heading", { level: 2 }),
    keep: page.getByRole("group", { name: "Decision" }).getByRole("button", { name: "Keep", exact: true }),
    said: line.locator("[data-toast]"),
  };
};

for (const [width, height] of [[320, 568], [390, 844], [600, 900]]) test(`two answers close together at ${width}: the newest takes the line, with its own Undo`, async ({ page }) => {
  const { title, keep, said } = await openCard(page, { width, height });
  const one = await title.innerText();
  await keep.click();
  await expect(title).not.toHaveText(one);
  const two = await title.innerText();
  await expect(said).toContainText(one);
  await keep.click();
  await expect(said).toContainText(two);
  await expect(page.locator("[data-toast]")).toHaveCount(1);
  await said.getByRole("button", { name: "Undo" }).click();
  await expect(title).toHaveText(two);
  // The older one doesn't come back.
  await expect(said).toHaveText("Undone");
  await expect(page.locator("[data-toast]")).toHaveCount(0, { timeout: 10_000 });

  // Back as it was for the other tests.
  await page.goto("/dashboard/review?view=list&s=kept");
  const more = page.getByRole("button", { name: `More for ${one}`, exact: true }).locator("visible=true").first();
  await hydrated(more);
  await more.click();
  await page.getByRole("menuitem", { name: "Back to Needs review" }).click();
  await expect(toasts(page, "is back in Needs review")).toBeVisible();
});

test("a failed save shows at the bottom, also while an answer is in the line, and never covers the round buttons", async ({ page }) => {
  const { title, keep, said, line } = await openCard(page, { width: 320, height: 568 });
  const one = await title.innerText();
  const failed = toasts(page, "Nothing changed. Try again.");
  await drop(page);
  await keep.click();
  await expect(failed).toBeVisible();
  await expect(title).toHaveText(one);
  await expect(said).toHaveCount(0);
  await expect(line.locator("p")).toBeVisible();
  const round = (await keep.boundingBox())!;
  expect((await failed.boundingBox())!.y).toBeGreaterThanOrEqual(round.y + round.height);
  await page.unroute(PRESSES);
  await keep.click();
  await expect(said).toContainText(one);
  await expect(failed).toBeVisible();
  await said.getByRole("button", { name: "Undo" }).click();
  await expect(title).toHaveText(one);
  await expect(said).toHaveText("Undone");
});

test("the full review: Undo moves the page and the music together, also when the answer is slow or refused", async ({ page }) => {
  test.setTimeout(120_000);
  const { first } = await openQueue(page);
  await page.goto(`/dashboard/review?view=queue&full=1&t=${first}`);
  const card = page.locator("#review-card");
  const title = card.getByRole("heading", { level: 2 }).first();
  const play = card.locator("[data-card-play]");
  const kept = toasts(page, "added to Prepare for set");
  await hydrated(play);
  const one = await title.innerText();
  await play.click();
  await expect(play).toHaveAccessibleName(`Pause ${one}`);
  await page.keyboard.press("k");
  await expect(title).not.toHaveText(one);
  const two = await title.innerText();
  await expect(play).toHaveAccessibleName(`Pause ${two}`);
  await expect(kept).toBeVisible();
  const release = await hold(page);
  let press = sent(page);
  await page.keyboard.press("u");
  await press;
  // The track and the music are back before the answer; its own page follows it.
  await expect(title).toHaveText(one);
  await expect(play).toHaveAccessibleName(`Pause ${one}`);
  release();
  await expect(toasts(page, "Undone")).toBeVisible();
  await expect(title).toHaveText(one);
  await expect(play).toHaveAccessibleName(`Pause ${one}`);
  await page.unroute(PRESSES);

  // Refused: the page and the music go back to where they were.
  await expect(page).toHaveURL(new RegExp(`[?&]t=${first}(&|$)`));
  const keep = card.getByRole("button", { name: /^Keep/ });
  await hydrated(keep);
  await expect(keep).toBeEnabled();
  await keep.click();
  await expect(title).toHaveText(two);
  await expect(kept).toBeVisible();
  await drop(page);
  press = sent(page);
  await page.keyboard.press("u");
  await press;
  await expect(toasts(page, "Nothing changed. Try again.")).toBeVisible();
  await expect(title).toHaveText(two);
  await expect(play).toHaveAccessibleName(`Pause ${two}`);
  await page.unroute(PRESSES);
  await putBack(page, first);
});

/** The full review with one track playing, then kept: the next one is open, its page is here and the message is up. */
const keptInFull = async (page: Page, size?: { width: number; height: number }) => {
  const { first } = await openQueue(page);
  if (size) await page.setViewportSize(size);
  await page.goto(`/dashboard/review?view=queue&full=1&t=${first}`);
  const card = page.locator("#review-card");
  const title = card.getByRole("heading", { level: 2 }).first();
  const play = card.locator("[data-card-play]");
  const keep = card.getByRole("button", { name: /^Keep/ });
  const loading = card.locator('[aria-busy="true"]');
  const on = async (name: string, why?: string) => {
    await expect(title, why).toHaveText(name);
    await expect(play).toHaveAccessibleName(`Pause ${name}`);
  };
  await hydrated(play);
  const one = await title.innerText();
  await play.click();
  await on(one);
  await page.keyboard.press("k");
  await expect(title).not.toHaveText(one);
  const two = await title.innerText();
  await on(two);
  const kept = (name: string) => toasts(page, `“${name}” added to Prepare for set`);
  await expect(kept(one)).toBeVisible();
  await expect(loading).toHaveCount(0);
  await hydrated(keep);
  const second = new URL(page.url()).searchParams.get("t")!;
  expect(second).not.toBe(first);
  return { first, second, one, two, title, on, kept, loading };
};
/** A Keep or an Undo, not the empty request a track's page sends by itself when it opens. */
const answer = (r: Request) => r.method() === "POST" && PRESSES.test(r.url()) && r.postData() !== "[]";

for (const by of ["U", "the Undo button"] as const) for (const saved of [true, false]) {
  test(`the full review, ${by} while another track's page is still loading: ${saved ? "the track and the music come back" : "a refused Undo goes back and says so"}`, async ({ page }) => {
    test.setTimeout(120_000);
    const { first, one, two, title, on, kept, loading } = await keptInFull(page);
    let release = () => {};
    const held = new Promise<void>((done) => (release = done));
    let asked = 0;
    await page.route(PRESSES, async (r) => {
      if (r.request().method() === "GET") await held;
      else if (answer(r.request()) && ++asked && !saved) return r.abort();
      await r.continue();
    });
    await page.keyboard.press("j");
    await expect(title).not.toHaveText(two);
    const three = await title.innerText();
    await on(three);
    await expect(loading).toBeVisible();
    const answered = saved ? page.waitForResponse((r) => answer(r.request())) : null;
    if (by === "U") await page.keyboard.press("u");
    else await kept(one).getByRole("button", { name: /^Undo/ }).click();
    await on(one, "back on the press, while the page is still held");
    await expect(kept(one)).toHaveCount(0);
    release();
    // Saved, this message's button says nothing more; only the U key says Undone.
    const says = !saved ? "Nothing changed. Try again." : by === "U" ? "Undone" : null;
    if (answered) expect((await answered).ok()).toBe(true);
    if (says) await expect(toasts(page, says)).toBeVisible();
    await on(saved ? one : three);
    await expect(loading).toHaveCount(0);
    if (saved) await expect(page).toHaveURL(new RegExp(`[?&]t=${first}(&|$)`));
    expect(asked).toBe(1);
    if (saved) await expect(kept(one)).toHaveCount(0);
    for (const other of ["Undone", "Nothing changed. Try again."].filter((m) => m !== says)) await expect(toasts(page, other)).toHaveCount(0);
    await page.unroute(PRESSES);
    if (!saved) await putBack(page, first);
  });
}

for (const newest of ["refused", "saved"] as const)
  test(`the full review, two Undos close together, the older one refused and the newest ${newest}: a track with its own page is up`, async ({ page }) => {
    test.setTimeout(120_000);
    const { first, second, one, two, title, on, kept, loading } = await keptInFull(page);
    await page.keyboard.press("k");
    await expect(title).not.toHaveText(two);
    const three = await title.innerText();
    await on(three);
    await expect(kept(two)).toBeVisible();
    await expect(loading).toHaveCount(0);
    let release = () => {};
    const held = new Promise<void>((done) => (release = done));
    let asked = 0;
    await page.route(PRESSES, async (r) => {
      if (!answer(r.request())) return r.continue();
      const saves = ++asked === 1 && newest === "saved";
      await held;
      await (saves ? r.continue() : r.abort());
    });
    await kept(two).getByRole("button", { name: /^Undo/ }).click();
    await on(two);
    await kept(one).getByRole("button", { name: /^Undo/ }).click();
    await on(one);
    release();
    await expect(toasts(page, "Nothing changed. Try again.")).toHaveCount(newest === "saved" ? 1 : 2);
    // Each refused Undo is named.
    await expect(toasts(page, `Couldn't save that for “${one}”`)).toBeVisible();
    await expect(toasts(page, `Couldn't save that for “${two}”`)).toHaveCount(newest === "saved" ? 0 : 1);
    // Back past both, or to the one that did come back; never a card left loading, with its buttons off.
    await on(newest === "saved" ? two : three);
    await expect(loading).toHaveCount(0);
    await expect(page.locator("#review-card").getByRole("button", { name: /^Keep/ })).toBeEnabled();
    if (newest === "saved") await expect(page).toHaveURL(new RegExp(`[?&]t=${second}(&|$)`));
    expect(asked).toBe(2);
    await page.unroute(PRESSES);
    if (newest === "refused") await putBack(page, second);
    await putBack(page, first);
  });

for (const saved of [true, false])
  test(`the full review, U while a second Keep is still being saved: the second track comes back and the first stays kept (${saved ? "saved" : "refused"})`, async ({ page }) => {
    test.setTimeout(120_000);
    const { first, second, two, title, on, kept, loading } = await keptInFull(page);
    let release = () => {};
    const held = new Promise<void>((done) => (release = done));
    let asked = 0;
    await page.route(PRESSES, async (r) => {
      if (!answer(r.request()) || ++asked > 1) return r.continue();
      await held;
      await (saved ? r.continue() : r.abort());
    });
    await page.keyboard.press("k");
    await expect.poll(() => asked).toBe(1);
    await expect(title).not.toHaveText(two);
    await expect(loading).toBeVisible();
    await expect(kept(two)).toHaveCount(0);
    await page.keyboard.press("u");
    await on(two, "back on the press, while its own Keep is still held");
    expect(asked).toBe(1);
    release();
    await expect(toasts(page, saved ? "Undone" : "Nothing changed. Try again.")).toBeVisible();
    await expect(toasts(page, saved ? "Nothing changed. Try again." : "Undone")).toHaveCount(0);
    await expect(kept(two)).toHaveCount(0);
    await expect(loading).toHaveCount(0);
    await on(two);
    await expect(page).toHaveURL(new RegExp(`[?&]t=${second}(&|$)`));
    expect(asked).toBe(saved ? 2 : 1);
    await page.unroute(PRESSES);
    // Among the kept ones: the first track, and not the second. Then as it was for the other tests.
    await putBack(page, first);
    await expect(page.locator(`[data-row="${second}"]`)).toHaveCount(0);
  });

/** Where the messages were drawn frame by frame: how often they changed place, and how tall their line was. */
const settled = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<{ moves: number; inLine: boolean; heights: number[] }>((done) => {
        const at = () => !!document.querySelector("[data-queue-toasts] [data-toast-region]");
        const seen: number[] = [];
        let [was, moves] = [at(), 0];
        const end = performance.now() + 800;
        const look = () => {
          const now = at();
          if (now !== was) moves++;
          was = now;
          const tall = Math.round(document.querySelector("[data-queue-toasts]")?.getBoundingClientRect().height ?? 0);
          if (seen.at(-1) !== tall) seen.push(tall);
          if (performance.now() < end) requestAnimationFrame(look);
          else done({ moves, inLine: now, heights: seen });
        };
        look();
      }),
  );
/** On screen and on top as they lie, before any press scrolls the page: nothing covers a message's Undo. */
const uncovered = (undo: Locator) =>
  undo.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return [r.top + 2, r.top + r.height / 2, r.bottom - 2].every((y) => el.contains(document.elementFromPoint(r.left + r.width / 2, y)));
  });
const still = async (page: Page, ...undos: Locator[]) => {
  // Time for the one move to the bottom when the line has no room for them.
  await page.waitForTimeout(300);
  const seen = await settled(page);
  expect(seen.moves, `they changed place, heights ${seen.heights.slice(0, 8)}`).toBe(0);
  for (const undo of undos) expect(await uncovered(undo), "an Undo is covered").toBe(true);
};

/** The last three tracks waiting are kept one after another in the full review: three messages, the most that show. Any before them are kept first, without one. */
const keepThree = async (page: Page, size: { width: number; height: number }) => {
  const { rows } = await openQueue(page);
  const early = (await rows.evaluateAll((all) => all.map((r) => r.getAttribute("data-row")!))).slice(0, -3);
  const card = page.locator("#review-card");
  const title = card.getByRole("heading", { level: 2 }).first();
  const keep = card.getByRole("button", { name: /^Keep/ });
  const loading = card.locator('[aria-busy="true"]');
  const kept = toasts(page, "added to Prepare for set");
  for (const track of early) {
    await page.goto(`/dashboard/review?view=queue&full=1&t=${track}`);
    await hydrated(keep);
    await page.keyboard.press("k");
    await expect(kept).toBeVisible();
  }
  await page.setViewportSize(size);
  await page.goto("/dashboard/review?view=queue&full=1");
  const names: string[] = [];
  for (const n of [1, 2, 3]) {
    await expect(loading).toHaveCount(0);
    await hydrated(keep);
    names.push(await title.innerText());
    await page.keyboard.press("k");
    await expect(kept).toHaveCount(n);
    if (n < 3) await expect(title).not.toHaveText(names[n - 1]);
  }
  const of = (name: string) => toasts(page, `“${name}” added to Prepare for set`);
  const undo = (name: string) => of(name).getByRole("button", { name: /^Undo/ });
  const takeBackAll = async (...some: string[]) => {
    for (const name of some) {
      const saved = page.waitForResponse((r) => answer(r.request()));
      await undo(name).click({ timeout: 5_000 });
      await saved;
      await expect(title).toHaveText(name);
      await expect(of(name)).toHaveCount(0);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    for (const track of early) await putBack(page, track);
  };
  return { names, title, loading, of, undo, takeBackAll };
};

for (const size of [{ width: 1440, height: 900 }, { width: 768, height: 660 }, { width: 390, height: 844 }, { width: 844, height: 390 }]) {
  const at = `${size.width} by ${size.height}`;
  const undo = (message: Locator) => message.getByRole("button", { name: /^Undo/ });

  test(`the full review at ${at}: two messages stay where they are, and each Undo can be pressed`, async ({ page }) => {
    test.setTimeout(120_000);
    const { one, two, title, on, kept, loading } = await keptInFull(page, size);
    await page.keyboard.press("k");
    await expect(title).not.toHaveText(two);
    await expect(kept(two)).toBeVisible();
    await expect(loading).toHaveCount(0);
    await still(page, undo(kept(one)), undo(kept(two)));
    const sent = () => page.waitForResponse((r) => answer(r.request()));
    let saved = sent();
    await undo(kept(two)).click({ timeout: 5_000 });
    await on(two);
    await saved;
    await expect(kept(two)).toHaveCount(0);
    await still(page, undo(kept(one)));
    saved = sent();
    await undo(kept(one)).click({ timeout: 5_000 });
    await on(one);
    await saved;
    await expect(kept(one)).toHaveCount(0);
  });

  test(`the full review at ${at}: the messages stay where they are while a track's page is loading, and each Undo can be pressed`, async ({ page }) => {
    test.setTimeout(120_000);
    const { names: [one, two, three], title, loading, of, undo, takeBackAll } = await keepThree(page, size);
    await still(page, undo(one), undo(two), undo(three));
    let release = () => {};
    const held = new Promise<void>((done) => (release = done));
    await page.route(PRESSES, async (r) => {
      await held;
      await r.continue();
    });
    await undo(two).click({ timeout: 5_000 });
    await expect(title).toHaveText(two);
    await expect(of(two)).toHaveCount(0);
    await expect(loading).toBeVisible();
    await still(page, undo(one), undo(three));
    await expect(loading).toBeVisible();
    release();
    await expect(loading).toHaveCount(0);
    await page.unroute(PRESSES);
    await still(page, undo(one), undo(three));
    await takeBackAll(three, one);
  });

  test(`the full review at ${at}: three messages stay where they are when the Queue is clear, and each Undo can be pressed`, async ({ page }) => {
    test.setTimeout(120_000);
    const { names, undo, takeBackAll } = await keepThree(page, size);
    const tab = (name: RegExp) => page.getByRole("navigation", { name: "Status" }).getByRole("link", { name });
    await tab(/^Kept/).click();
    await expect(page).toHaveURL(/[?&]s=kept/);
    await tab(/^Needs review/).click();
    await expect(page.getByRole("heading", { name: "Queue is clear" })).toBeVisible();
    await still(page, ...names.map(undo));
    await takeBackAll(...names.toReversed());
  });
}

test("the full review: scrolled away from their line, messages show at the bottom, and the next one is back in the line once they have gone", async ({ page }) => {
  test.setTimeout(120_000);
  const { first, one, two, title, kept, loading } = await keptInFull(page, { width: 844, height: 390 });
  const inLine = page.locator("[data-queue-toasts] [data-toast]");
  const line = page.locator("[data-queue-toasts]");
  await line.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await expect(kept(one)).toBeVisible();
  await expect(inLine).toHaveCount(1);
  await page.locator(".review-list").evaluate((el) => el.scrollIntoView({ block: "end" }));
  await expect(line).not.toBeInViewport();
  await expect(inLine).toHaveCount(0);
  await expect(kept(one)).toBeInViewport({ ratio: 1 });
  await kept(one).getByRole("button", { name: "Dismiss" }).click();
  await expect(kept(one)).toHaveCount(0);
  await line.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await page.keyboard.press("k");
  await expect(title).not.toHaveText(two);
  await expect(loading).toHaveCount(0);
  await line.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await expect(inLine).toHaveCount(1);
  await expect(kept(two)).toBeVisible();
  const saved = page.waitForResponse((r) => answer(r.request()));
  await kept(two).getByRole("button", { name: /^Undo/ }).click();
  await saved;
  await page.setViewportSize({ width: 1440, height: 900 });
  await putBack(page, first);
});

test("the full review, U when the Queue is clear: the last track comes back", async ({ page }) => {
  test.setTimeout(120_000);
  const { rows } = await openQueue(page);
  const waiting = await rows.evaluateAll((all) => all.map((r) => r.getAttribute("data-row")!));
  const card = page.locator("#review-card");
  const kept = toasts(page, "added to Prepare for set");
  const keepOpen = async (at: string) => {
    await page.goto(`/dashboard/review?view=queue&full=1${at}`);
    await hydrated(card.getByRole("button", { name: /^Keep/ }));
    await page.keyboard.press("k");
    await expect(kept).toBeVisible();
  };
  for (const track of waiting.slice(0, -1)) await keepOpen(`&t=${track}`);
  // Without a track in the address, as from the tabs: nothing is open once the last one is answered.
  await keepOpen("");
  const clear = page.getByRole("heading", { name: "Queue is clear" });
  await expect(clear).toBeVisible();
  await hydrated(page.getByRole("button", { name: "Undo last decision" }));
  let asked = 0;
  page.on("request", (r) => answer(r) && asked++);
  await page.keyboard.press("u");
  await expect(clear, "gone after U").toHaveCount(0);
  await expect(toasts(page, "Undone")).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`[?&]t=${waiting.at(-1)}(&|$)`));
  await expect(card.getByRole("button", { name: /^Keep/ })).toHaveAttribute("aria-pressed", "false");
  expect(asked).toBe(1);
  for (const track of waiting.slice(0, -1)) await putBack(page, track);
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
    const press = page.waitForRequest(answer);
    await kept.last().getByRole("button", { name: /^Undo/ }).click();
    await expect(row(track)).toBeVisible();
    // Answered: the test never ends with an Undo still on the way.
    await (await press).response();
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
