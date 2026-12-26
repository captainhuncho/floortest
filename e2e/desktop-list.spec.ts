import { expect, hydrated, logIn, QUEUE_SIZE, test } from "./fixtures";

/**
 * The Review Queue on a laptop (new design, 19 Dec; review/QueueTable.tsx): a table at every Queue address, the playing
 * track beside it, the search and Filters in the top bar. Below 1024px the Queue is the card (queue-card.spec.ts).
 */
test("laptop: a Queue address shows the table, and a track link opens its track beside it", async ({ page }) => {
  await logIn(page, "demo@floortest.test");
  const card = page.locator("[data-hero-card]");
  const rows = page.locator("[data-row]");
  const panel = page.getByRole("complementary", { name: "Playing" });

  await page.context().addCookies([{ name: "ft_submissions_view", value: "queue", url: page.url() }]);
  await page.goto("/dashboard/review?view=queue");
  await expect(rows.first()).toBeVisible();
  await expect(card).toBeHidden();
  await expect(page.getByRole("group", { name: "Layout" })).toBeHidden();
  await expect(page.getByRole("heading", { level: 1, name: "Review Queue" })).toBeVisible();
  // Nothing is open until a track is played or linked to.
  await expect(panel).toHaveCount(0);

  const id = await rows.last().getAttribute("data-row");
  await page.goto(`/dashboard/review?view=queue&s=all&t=${id}`);
  const row = page.locator(`[data-row="${id}"]`);
  await expect(row).toHaveAttribute("aria-current", "true");
  await expect(row).toBeInViewport();
  await expect(panel).toBeVisible();
  await expect(panel).toContainText("Paused");
  // Closing the panel gives the list its width back.
  await hydrated(panel.getByRole("button", { name: "Close" }));
  await panel.getByRole("button", { name: "Close" }).click();
  await expect(panel).toHaveCount(0);

  // The full review (comments, stems, history) is one step further, and leads back.
  await row.getByRole("button", { name: /^More for / }).click();
  await page.getByRole("menuitem", { name: "Details" }).click();
  await page.getByRole("dialog", { name: "Details" }).getByRole("link", { name: "Open full review" }).click();
  await expect(page).toHaveURL(new RegExp(`t=${id}&full=1$`));
  await expect(card.first()).toBeVisible();
  await page.getByRole("link", { name: /Back to the List/ }).click();
  await expect(page).toHaveURL(new RegExp(`view=list&s=all&t=${id}$`));
});

test("laptop: a row plays, the heads sort, the menu works from the keyboard, K and Undo decide", async ({ page }) => {
  await logIn(page, "demo@floortest.test");
  await page.goto("/dashboard/review?view=list");
  const table = page.getByRole("table", { name: "Review Queue" });
  const panel = page.getByRole("complementary", { name: "Playing" });
  const rows = page.locator("[data-row]");
  const head = table.getByRole("columnheader", { name: /BPM/i });
  await hydrated(head.getByRole("button"));

  // Up, down, then the list's own order again.
  const order = () => rows.evaluateAll((all) => all.map((r) => (r as HTMLElement).dataset.row));
  const own = await order();
  for (const way of ["ascending", "descending", "none"]) {
    await head.getByRole("button").click();
    await expect(head).toHaveAttribute("aria-sort", way);
  }
  expect(await order()).toEqual(own);

  // The row plays its track, and the panel opens on it.
  const first = rows.first();
  const id = await first.getAttribute("data-row");
  await first.getByRole("button", { name: /^Play / }).click();
  await expect(panel).toContainText("Playing");
  await expect(first.locator('[data-bars="playing"]').filter({ visible: true })).toHaveCount(1);
  await expect(first).toHaveAttribute("aria-current", "true");
  await expect(page.locator("[data-player-bar]")).toBeVisible();
  await page.keyboard.press("Space");
  await expect(panel).toContainText("Paused");
  await expect(first.locator('[data-bars="paused"]').filter({ visible: true })).toHaveCount(1);

  // The menu opens on its first item, wraps, and gives focus back to its button.
  const more = first.getByRole("button", { name: /^More for / });
  await more.click();
  const menu = page.getByRole("menu");
  const items = menu.getByRole("menuitem");
  await expect(items.first()).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(items.last()).toBeFocused();
  // While it is open K belongs to it, not to the track.
  await page.keyboard.press("k");
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(more).toBeFocused();
  await expect(page.locator(`[data-row="${id}"]`)).toBeVisible();

  // K keeps the open track: it leaves the list at once and the next one opens. U brings it back.
  await page.keyboard.press("k");
  await expect(page.locator(`[data-row="${id}"]`)).toHaveCount(0);
  await expect(page.locator("[data-toast]").filter({ hasText: ": Kept" })).toBeVisible();
  await expect(panel).toBeVisible();
  await page.keyboard.press("u");
  await expect(page.locator(`[data-row="${id}"]`)).toBeVisible();
  // Undone is said only once the server has it: leaving sooner could drop the save and take the track from the next test.
  await expect(page.locator("[data-toast]").filter({ hasText: "Undone" })).toBeVisible();
});

test("small laptop: a title has room beside the panel, and the columns come back when it closes", async ({ page }) => {
  await logIn(page, "demo@floortest.test");
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto("/dashboard/review?view=list");
  const table = page.getByRole("table", { name: "Review Queue" });
  const panel = page.getByRole("complementary", { name: "Playing" });
  const head = (name: string) => table.getByRole("columnheader", { name });
  const play = page.locator("[data-row]").first().getByRole("button", { name: /^Play / });
  await hydrated(play);
  await expect(head("genre")).toBeVisible();
  await play.click();
  await expect(panel).toBeVisible();

  /** The narrowest room for a title's words, whether two heads touch, and whether anything passes the table's edge. */
  const measure = () =>
    table.evaluate((t) => {
      const heads = [...t.querySelectorAll("[role=columnheader]")].map((h) => (h.querySelector("button") ?? h).getBoundingClientRect()).filter((b) => b.width > 0);
      const words = [...t.querySelectorAll("[data-row]")].map((r) => r.children[1].getBoundingClientRect().width - 50); // less the cover and its gap
      return {
        words: Math.min(...words),
        touching: heads.some((b, i) => i > 0 && b.left < heads[i - 1].right),
        past: [...t.querySelectorAll("[role=cell]")].some((c) => c.getBoundingClientRect().right > t.getBoundingClientRect().right),
      };
    });
  const widths = [1024, 1180, 1279, 1280, 1440];
  const seen: Record<number, Awaited<ReturnType<typeof measure>>> = {};
  for (const width of widths) {
    await page.setViewportSize({ width, height: 820 });
    seen[width] = await measure();
  }
  // A readable title is about 15 letters: 120px. The message lists every width, so one failure shows them all.
  expect(widths.filter((w) => seen[w].words < 120), `no room for a title: ${JSON.stringify(seen)}`).toEqual([]);
  expect(widths.filter((w) => seen[w].touching || seen[w].past), `heads or cells collide: ${JSON.stringify(seen)}`).toEqual([]);
  for (const width of widths) {
    await page.setViewportSize({ width, height: 820 });
    for (const name of ["genre", "bpm"]) await expect(head(name)).toBeVisible({ visible: width >= 1280 });
  }

  await page.setViewportSize({ width: 1024, height: 768 });
  await panel.getByRole("button", { name: "Close" }).click();
  await expect(head("genre")).toBeVisible();
  await expect(head("bpm")).toBeVisible();
});

test("laptop: after K and U on the keyboard, Space is for the track that came back", async ({ page }) => {
  await logIn(page, "demo@floortest.test");
  await page.goto("/dashboard/review?view=list");
  const panel = page.getByRole("complementary", { name: "Playing" });
  const first = page.locator("[data-row]").first();
  const id = await first.getAttribute("data-row");
  const row = page.locator(`[data-row="${id}"]`);
  const play = row.getByRole("button", { name: /^(Play|Pause) / });
  await hydrated(play);
  await play.click();
  await expect(panel).toContainText("Playing");
  const title = await panel.getByRole("heading", { level: 2 }).innerText();

  await page.keyboard.press("k");
  await expect(row).toHaveCount(0);
  await expect(panel.getByRole("heading", { level: 2 })).not.toHaveText(title);
  await expect(page.locator("[data-toast]").filter({ hasText: ": Kept" })).toBeVisible();
  await page.keyboard.press("u");
  await expect(panel.getByRole("heading", { level: 2 })).toHaveText(title);
  await expect(panel).toContainText("Playing");
  await expect(play).toBeFocused();
  await page.keyboard.press("Space");
  await expect(panel).toContainText("Paused");
  await expect(panel.getByRole("heading", { level: 2 })).toHaveText(title);
  // Undone is said only once the server has it: leaving sooner could drop the save and take the track from the next test.
  await expect(page.locator("[data-toast]").filter({ hasText: "Undone" })).toBeVisible();
});

test("laptop: Energy and cues, Report and Move open as one window each, and a download says the sender is told when it finishes", async ({ page }) => {
  await logIn(page, "demo@floortest.test");
  await page.goto("/dashboard/review?view=list&s=kept");
  const row = page.locator("[data-row]").first();
  const more = row.getByRole("button", { name: /^More for / });
  await hydrated(more);
  const choose = async (item: string) => {
    await more.click();
    await page.getByRole("menuitem", { name: item, exact: true }).click();
  };

  await choose("Energy and cues");
  const prep = page.getByRole("dialog", { name: "Energy and cues" });
  await expect(prep.getByText("Set prep")).toHaveCount(0);
  const four = prep.getByRole("group", { name: "Energy" }).getByRole("button", { name: "4" });
  // The dialog scales from 97% on entry. Measure the final hit target.
  await expect.poll(async () => {
    const box = await four.boundingBox();
    return box ? Math.min(box.width, box.height) : 0;
  }).toBeGreaterThanOrEqual(44);
  await four.click();
  await expect(four).toHaveAttribute("aria-pressed", "true");
  await prep.getByRole("button", { name: "Close" }).click();

  await choose("Report");
  const report = page.getByRole("dialog", { name: "Report this track" });
  await expect(report.getByText("Report this track")).toHaveCount(1);
  await expect(report.getByRole("button", { name: "Send report" })).toBeVisible();
  await report.getByRole("button", { name: "Close" }).click();

  await choose("Move to callout");
  const move = page.getByRole("dialog", { name: "Move to callout" });
  await expect(move).toBeVisible();
  await move.getByRole("button", { name: "Close" }).click();

  const file = page.waitForEvent("download");
  await choose("Download");
  // The note shows at the press and stays six seconds; the file itself can take longer to start.
  await expect(page.locator("[data-toast]").filter({ hasText: /Downloading .+\. The sender is told when it finishes\./ })).toBeVisible();
  await file;
});

test("laptop: the search and Filters in the top bar narrow the list through the address", async ({ page }) => {
  await logIn(page, "demo@floortest.test");
  await page.goto("/dashboard/review?view=list&s=all");
  const search = page.getByRole("searchbox", { name: "Search title, artist or sender" }).filter({ visible: true });
  await hydrated(search);
  // Typing is never a decision.
  await search.fill("kx no such track");
  await search.press("Enter");
  await expect(page).toHaveURL(/view=list&s=all&q=kx/);
  await expect(page.getByText("No tracks match that search.").filter({ visible: true })).toBeVisible();

  await page.goto("/dashboard/review?view=list&s=all");
  const open = page.getByRole("button", { name: /^Filters/ }).filter({ visible: true });
  await hydrated(open);
  await open.click();
  const sheet = page.getByRole("dialog", { name: "Filters" });
  await sheet.getByRole("switch", { name: "Verified senders only" }).click();
  await expect(page).toHaveURL(/verified=1/);
  await sheet.getByRole("button", { name: "Clear all" }).click();
  await expect(page).not.toHaveURL(/verified/);
  await sheet.getByRole("button", { name: "Done" }).click();
  await expect(sheet).toBeHidden();
});

test("below 1024px: the card has a List link, and the list a way back to the card", async ({ page }) => {
  await page.setViewportSize(QUEUE_SIZE);
  await logIn(page, "demo@floortest.test");
  await page.goto("/dashboard/review?view=queue");
  await expect(page.locator("[data-hero-card]")).toBeVisible();
  await page.getByRole("link", { name: "List", exact: true }).click();
  await expect(page).toHaveURL(/view=list$/);
  await expect(page.locator("[data-row]").first()).toBeVisible();
  await page.getByRole("group", { name: "Layout" }).getByRole("button", { name: "Queue" }).click();
  await expect(page.locator("[data-hero-card]")).toBeVisible();
});
