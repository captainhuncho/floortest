import type { Locator } from "@playwright/test";
import { answerSent, expect, hydrated, logIn, signUp, test } from "./fixtures";

/** The Queue on a phone (new design, 19 Dec; review/QueueCard.tsx): tap to play, swipe or press a round button to decide. */
for (const size of [{ width: 390, height: 844 }, { width: 320, height: 568 }]) {
  test(`phone ${size.width}: the card plays, a drag decides, a scroll does not, and Undo brings it back`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize(size);
    await logIn(page, "demo@floortest.test");
    await page.goto("/dashboard/review?view=queue");
    const card = page.locator("[data-hero-card]");
    const title = card.getByRole("heading", { level: 2 });
    const play = card.locator("[data-card-play]");
    await hydrated(play);
    await expect(play).toContainText("Tap to play");
    const first = await title.innerText();

    // Every control on the card is at least 44px, and nothing runs off the side.
    const keep = page.getByRole("button", { name: "Keep", exact: true }).filter({ visible: true });
    const pass = page.getByRole("button", { name: "Not for me", exact: true }).filter({ visible: true });
    for (const b of [keep, pass, card.getByRole("button", { name: /^More for / })]) {
      const box = (await b.boundingBox())!;
      expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    // Keep, then Not for me, on the artwork's top right corner: 12px in, 12px apart, and clear of the words on it.
    const onTheArtwork = async () => {
      const [k, p, art] = [(await keep.boundingBox())!, (await pass.boundingBox())!, (await play.boundingBox())!];
      const gaps = [p.x - k.x - k.width, art.x + art.width - p.x - p.width, k.y - art.y, p.y - art.y];
      expect(gaps.map(Math.round)).toEqual([12, 12, 12, 12]);
      const tag = (await play.getByText("Tap to play").boundingBox())!;
      expect(k.y + k.height).toBeLessThanOrEqual(tag.y);
    };
    await onTheArtwork();
    // They scroll away with the card, so they never cover a row under Up next.
    await page.evaluate(() => scrollTo(0, 120));
    await onTheArtwork();
    await page.evaluate(() => scrollTo(0, 0));

    const drag = async (dx: number, dy: number) => {
      const box = (await play.boundingBox())!;
      const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + dx, y + dy, { steps: 8 });
      await page.mouse.up();
    };
    // Out of the way while the card is swiped, back when it springs home.
    const group = page.getByRole("group", { name: "Decision" });
    const box = (await play.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 40, box.y + box.height / 2, { steps: 8 });
    await expect(group).toHaveCSS("opacity", "0");
    await page.mouse.move(box.x + box.width / 2 + 20, box.y + box.height / 2, { steps: 4 });
    await page.waitForTimeout(400); // slow, so letting go is not a flick
    await page.mouse.up();
    await expect(group).toHaveCSS("opacity", "1");
    await expect(title).toHaveText(first);

    await drag(6, 90);
    await drag(25, 0);
    await expect(title).toHaveText(first);
    await expect(play).toHaveAccessibleName(/^Play /);

    await drag(150, 4);
    await expect(title).not.toHaveText(first);
    const said = page.locator("[data-waiting-line] [data-toast]");
    const toast = said.filter({ hasText: /kept/ });
    await toast.getByRole("button", { name: /^Undo/ }).click();
    await expect(title).toHaveText(first);

    // A press on Not for me answers the track; it doesn't play it.
    await pass.click();
    await expect(title).not.toHaveText(first);
    await expect(play).toHaveAccessibleName(/^Play /);
    await said.filter({ hasText: /not for me/ }).getByRole("button", { name: /^Undo/ }).click();
    await expect(title).toHaveText(first);

    await play.click();
    await expect(play).toHaveAccessibleName(/^Pause /);
    await play.click();
    await expect(play).toContainText("Paused");

    // The artist, the title and the line under them all open Details.
    const words = (await title.boundingBox())!;
    await page.mouse.click(words.x + words.width / 2, words.y + words.height / 2);
    const details = page.getByRole("dialog", { name: "Details" });
    await expect(details.getByRole("heading", { name: "History" })).toBeVisible();
    await details.getByRole("button", { name: "Close" }).click();
    await expect(details).toBeHidden();

    // A row under Up next takes the card, playing.
    const next = page.getByRole("region", { name: "Up next" }).getByRole("button", { name: /^Play / }).first();
    const name = (await next.getAttribute("aria-label"))!.replace(/^Play /, "").replace(/ by .*$/, "");
    await next.click();
    await expect(title).toHaveText(name);
    await expect(play).toHaveAccessibleName(/^Pause /);
  });
}

test("the round buttons: on the artwork up to 663px, beside the card and its list from 664px", async ({ page }) => {
  await page.setViewportSize({ width: 663, height: 900 });
  await logIn(page, "demo@floortest.test");
  await page.goto("/dashboard/review?view=queue");
  const play = page.locator("[data-card-play]");
  await hydrated(play);
  const round = page.getByRole("group", { name: "Decision" });
  for (const width of [599, 600, 663]) {
    await page.setViewportSize({ width, height: 900 });
    const [b, art] = [(await round.boundingBox())!, (await play.boundingBox())!];
    expect([art.x + art.width - b.x - b.width, b.y - art.y].map(Math.round), `at ${width}`).toEqual([12, 12]);
  }
  for (const width of [664, 768, 1000]) {
    await page.setViewportSize({ width, height: 900 });
    const [b, card] = [(await round.boundingBox())!, (await page.locator("[data-hero-card]").boundingBox())!];
    expect(b.x, `clear of the card's column at ${width}`).toBeGreaterThanOrEqual(card.x + card.width);
    expect(b.x + b.width, `on the screen at ${width}`).toBeLessThanOrEqual(width);
  }
  // Reached by keyboard: still round and the same size, with the edge itself in the theme's strong colour and no outline.
  const edge = (el: Element) => {
    const s = getComputedStyle(el);
    const probe = el.appendChild(document.createElement("i"));
    probe.style.color = "var(--desk-fill)";
    const strong = getComputedStyle(probe).color;
    probe.remove();
    const { width, height } = el.getBoundingClientRect();
    return { outline: s.outlineStyle, edge: s.borderTopWidth, strong: s.borderTopColor === strong, round: parseFloat(s.borderTopLeftRadius) >= width / 2, size: [width, height].map(Math.round) };
  };
  for (const [width, side] of [[390, 44], [768, 56]]) {
    await page.setViewportSize({ width, height: 900 });
    await page.getByRole("button", { name: /^More for / }).filter({ visible: true }).first().focus();
    for (const name of ["Keep", "Not for me"]) {
      await page.keyboard.press("Tab");
      const button = round.getByRole("button", { name, exact: true });
      await expect(button).toBeFocused();
      await expect.poll(() => button.evaluate(edge), { message: `${name} at ${width}` }).toEqual({ outline: "none", edge: "2px", strong: true, round: true, size: [side, side] });
    }
  }
});

test("an answer takes the line over the card: nothing moves, nothing is cut that matters, and it goes to the bottom out of view", async ({ page }) => {
  test.setTimeout(180_000);
  // From 1024px the Queue is a table, and the card is out of sight.
  await page.setViewportSize({ width: 390, height: 844 });
  await logIn(page, "demo@floortest.test");
  await page.goto("/dashboard/review?view=queue");
  const card = page.locator("[data-hero-card]");
  const title = card.getByRole("heading", { level: 2 });
  const play = card.locator("[data-card-play]");
  const round = page.getByRole("group", { name: "Decision" });
  const line = page.locator("[data-waiting-line]");
  const waiting = line.locator("> p");
  const said = line.locator("[data-toast]");
  const below = page.locator("[data-toast-region] [data-toast]");
  const list = page.locator("[data-queue-card]").getByRole("link", { name: "List" });
  const undo = said.getByRole("button", { name: "Undo" });
  const box = async (l: Locator) => (await l.boundingBox())!;
  const still = (l: Locator) => l.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)).then(() => undefined));
  await hydrated(play);
  const first = await title.innerText();
  const bigger = (size: string) => page.evaluate((s) => document.querySelector<HTMLElement>("[data-queue-card]")!.style.setProperty("--test-size", s), size);
  await page.addStyleTag({ content: "[data-queue-card] [data-toast], [data-queue-card] > div:first-child > a { font-size: var(--test-size, 14px) }" });
  for (const [width, height, size] of [[320, 568, 14], [320, 640, 28], [375, 667, 14], [390, 664, 14], [390, 844, 14], [663, 900, 14]]) {
    const at = `at ${width}x${height}, ${size}px`;
    await page.setViewportSize({ width, height });
    await page.evaluate(() => scrollTo(0, 0));
    await bigger(`${size}px`);
    await expect(waiting).toBeVisible();
    const before = (await box(card)).y;
    for (const [button, words] of [["Keep", "kept"], ["Not for me", "not for me"]]) {
      await round.getByRole("button", { name: button, exact: true }).click();
      await expect(said, at).toContainText(words);
      await still(said);
      await expect(waiting).toBeHidden();
      await expect(below).toHaveCount(0);
      const [m, u, l, row] = [await box(said), await box(undo), await box(list), await box(line)];
      expect((await box(card)).y, `the card stays ${at}`).toBe(before);
      expect(Math.round(row.height), at).toBe(44);
      expect(Math.min(u.width, u.height), `Undo ${at}`).toBeGreaterThanOrEqual(44);
      expect(l.x - u.x - u.width, `Undo and List apart ${at}`).toBeGreaterThanOrEqual(12);
      expect(u.x + u.width, `Undo inside the line ${at}`).toBeLessThanOrEqual(row.x + row.width + 0.5);
      expect(m.y).toBeGreaterThanOrEqual(row.y - 0.5);
      // The mark, and all of "kept", whatever the room.
      expect(Math.round((await box(said.locator("svg"))).width)).toBe(18);
      if (words === "kept") expect(await said.locator("> span").last().evaluate((el) => el.scrollWidth <= el.clientWidth + 1 || getComputedStyle(el).overflow === "visible")).toBe(true);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), at).toBe(true);
      await undo.click();
      await expect(title).toHaveText(first);
      await expect(said).toHaveText("Undone");
      expect((await box(card)).y).toBe(before);
    }
  }
  await bigger("14px");

  // By keyboard: Undo leaves the focus on the track that is back, and the message waits while it is on it.
  await page.setViewportSize({ width: 390, height: 664 });
  await round.getByRole("button", { name: "Keep", exact: true }).click();
  await expect(said).toContainText("kept");
  await undo.focus();
  await page.waitForTimeout(11_000);
  await expect(said).toContainText("kept");
  await page.keyboard.press("Enter");
  await expect(title).toHaveText(first);
  await expect(play).toBeFocused();
  await expect(said).toHaveText("Undone");

  // Scrolled away, and from 664px, it is at the bottom of the screen in today's words.
  await round.getByRole("button", { name: "Keep", exact: true }).click();
  await expect(said).toContainText("kept");
  // Room to scroll: the test desk's list is short.
  await page.evaluate(() => {
    document.body.style.paddingBottom = "1000px";
    scrollTo(0, 400);
  });
  const message = below.filter({ hasText: `${first}: Kept` });
  await expect(message).toBeVisible();
  await expect(said).toHaveCount(0);
  await still(message);
  expect((await box(message)).y).toBeGreaterThan(664 / 2);
  await page.evaluate(() => scrollTo(0, 0));
  await expect(said).toContainText("kept");
  await expect(below).toHaveCount(0);
  await page.setViewportSize({ width: 664, height: 900 });
  await expect(message).toBeVisible();
  await expect(said).toHaveCount(0);
  const press = answerSent(page);
  await message.getByRole("button", { name: /^Undo/ }).click();
  await expect(title).toHaveText(first);
  await (await press).response();
});

test("the last track answered: the message is in the line, over the words that nothing is left", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await logIn(page, "demo@floortest.test");
  await page.goto("/dashboard/review?view=queue");
  const title = page.locator("[data-hero-card]").getByRole("heading", { level: 2 });
  const keep = page.getByRole("group", { name: "Decision" }).getByRole("button", { name: "Keep", exact: true });
  const said = page.locator("[data-waiting-line] [data-toast]");
  await hydrated(keep);
  const kept: string[] = [];
  while (await title.count()) {
    kept.push(await title.innerText());
    await keep.click();
    await expect(said).toContainText(kept.at(-1)!);
    await expect(title.filter({ hasText: kept.at(-1)! })).toHaveCount(0);
  }
  await expect(page.getByText("Queue is clear.").filter({ visible: true })).toBeVisible();
  await expect(said).toContainText(kept.at(-1)!);
  const press = answerSent(page);
  await said.getByRole("button", { name: "Undo" }).click();
  await expect(title).toHaveText(kept.at(-1)!);
  await (await press).response();

  // Back as it was for the other tests.
  for (const track of kept.slice(0, -1)) {
    await page.goto("/dashboard/review?view=list&s=kept");
    const more = page.getByRole("button", { name: `More for ${track}`, exact: true }).locator("visible=true").first();
    await hydrated(more);
    await more.click();
    await page.getByRole("menuitem", { name: "Back to Needs review" }).click();
    await expect(page.locator("[data-toast]").filter({ hasText: "is back in Needs review" })).toBeVisible();
  }
});

test("a round button that is already the answer has a line inside its edge when reached by keyboard", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await logIn(page, "demo@floortest.test");
  await page.goto("/dashboard/review?view=queue");
  const keep = page.getByRole("group", { name: "Decision" }).getByRole("button", { name: "Keep", exact: true });
  await hydrated(keep);
  await page.getByRole("button", { name: /^More for / }).filter({ visible: true }).first().focus();
  await page.keyboard.press("Tab");
  await expect(keep).toBeFocused();
  const look = () => keep.evaluate((el) => {
    const probe = el.appendChild(document.createElement("i"));
    probe.style.color = "var(--color-ink)";
    const page = getComputedStyle(probe).color;
    probe.remove();
    const s = getComputedStyle(el);
    return { inside: s.boxShadow === `${page} 0px 0px 0px 2px inset`, edge: s.borderTopWidth, outline: s.outlineStyle };
  });
  await expect.poll(look).toEqual({ inside: false, edge: "2px", outline: "none" });
  // The look alone: a press would answer the track and bring the next one.
  await keep.evaluate((el) => el.setAttribute("aria-pressed", "true"));
  await expect.poll(look).toEqual({ inside: true, edge: "2px", outline: "none" });
});

test("a new desk with no tracks: one line and Share link, phone and laptop", async ({ page }) => {
  const stamp = Date.now();
  const handle = `empty${stamp}`;
  await signUp(page, { kind: "DJ", first: "Empty", last: "Desk", handle, email: `${handle}@example.test`, password: "Correct-Horse-Battery-77" });
  for (const size of [{ width: 390, height: 844 }, { width: 1280, height: 720 }]) {
    await page.setViewportSize(size);
    await page.goto("/dashboard/review");
    await expect(page.getByText("No tracks yet. Share your link to start receiving.").filter({ visible: true })).toHaveCount(1);
    await expect(page.locator("main").getByRole("button", { name: "Share link" }).filter({ visible: true })).toHaveCount(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
});
