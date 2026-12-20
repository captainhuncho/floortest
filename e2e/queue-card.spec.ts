import { expect, hydrated, logIn, signUp, test } from "./fixtures";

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
    // Keep stands over Not for me, both clear of the tabs.
    const [k, p] = [(await keep.boundingBox())!, (await pass.boundingBox())!];
    expect(k.y + k.height).toBeLessThanOrEqual(p.y);
    expect(p.y + p.height).toBeLessThanOrEqual((await page.locator("[data-tabbar]").boundingBox())!.y);

    const drag = async (dx: number, dy: number) => {
      const box = (await play.boundingBox())!;
      const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + dx, y + dy, { steps: 8 });
      await page.mouse.up();
    };
    await drag(6, 90);
    await drag(25, 0);
    await expect(title).toHaveText(first);
    await expect(play).toHaveAccessibleName(/^Play /);

    await drag(150, 4);
    await expect(title).not.toHaveText(first);
    const toast = page.locator("[data-toast]").filter({ hasText: `${first}: Kept` });
    await toast.getByRole("button", { name: /^Undo/ }).click();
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
