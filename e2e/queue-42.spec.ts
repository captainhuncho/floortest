import { answerSent, expect, hydrated, logIn, QUEUE_SIZE, test } from "./fixtures";

// The full review of one track (view=queue&full=1; the Queue itself is in queue-card.spec.ts and desktop-list.spec.ts).
// Direction D (owner, 20 Nov): one hero card per track. The card plays and pauses, a swipe or drag decides,
// the playlist plays, the mini and full players show progress.

test("tablet width, mouse and keys: the hero card has no wave, the playlist plays and sorts, typing never decides", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize(QUEUE_SIZE);
  await logIn(page, "demo@floortest.test");
  await page.goto("/dashboard/review?view=queue&full=1");
  const card = page.locator("#review-card");
  const list = page.getByRole("table", { name: "Up next" });
  await expect(card.getByText(/^1 of \d+$/).locator("visible=true")).toBeVisible();
  await expect(card.getByRole("slider")).toHaveCount(0);
  // The card itself is the play button; idle, it says how to start and nothing plays by itself.
  await expect(card.locator("[data-card-play]")).toHaveAccessibleName(/^Play /);
  await expect(card.locator("[data-hero-tag]")).toContainText("to play");

  // Not for me on the left, Keep on the right (the way the card swipes); only More sits above the card.
  const decision = card.getByRole("group", { name: "Decision" }).getByRole("button");
  await expect(decision.first()).toHaveText(/Not for me/);
  await expect(decision.nth(1)).toHaveText(/Keep/);
  await expect(card.getByRole("button", { name: "Reply", exact: true })).toHaveCount(0);
  await expect(card.getByRole("link", { name: "Download", exact: true })).toHaveCount(0);

  // Reply is a layer, opened from More: the panel opens with the cursor in the box. Letter keys typed there are text,
  // never a decision; Escape closes it, keeps the text and puts focus back on More.
  const title = await card.getByRole("heading", { level: 2 }).innerText();
  const replyButton = card.getByRole("button", { name: "More", exact: true });
  const openReply = async () => {
    await replyButton.click();
    await page.getByRole("menu", { name: "More" }).getByRole("menuitem", { name: "Reply" }).click();
  };
  await openReply();
  const panel = page.getByRole("dialog", { name: /^Reply to / });
  const box = panel.getByRole("textbox", { name: /^Your reply to / });
  await expect(box).toBeFocused();
  await page.keyboard.type("kx");
  await expect(box).toHaveValue("kx");
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await expect(replyButton).toBeFocused();
  await expect(card.getByRole("heading", { level: 2 })).toHaveText(title);
  await expect(card.getByRole("button", { name: /Keep/ })).toHaveAttribute("aria-pressed", "false");
  // With focus on a button in the panel (not in the box), K and X still belong to the panel: nothing is decided.
  await openReply();
  await panel.getByRole("button", { name: "Cancel" }).focus();
  await page.keyboard.press("k");
  await page.keyboard.press("x");
  await expect(panel).toBeVisible();
  // The track's own title: the open panel has a heading of its own.
  await expect(card.locator('h2[id^="track-h-"]')).toHaveText(title);
  await expect(card.getByRole("button", { name: /Keep/ })).toHaveAttribute("aria-pressed", "false");
  await page.keyboard.press("Escape");
  // Gone, not fading out: keys are ignored while a layer is still on screen.
  await expect(panel).toBeHidden();
  await expect(replyButton).toBeFocused();
  // R opens it again from the page, with the text still there.
  await page.keyboard.press("r");
  await expect(box).toBeFocused();
  await expect(box).toHaveValue("kx");
  await box.fill("");
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  // With single-key shortcuts switched off in this browser (Settings → Account), R does nothing.
  await page.evaluate(() => localStorage.setItem("ft:shortcuts", "off"));
  await page.keyboard.press("r");
  await expect(panel).toBeHidden();
  await page.evaluate(() => localStorage.removeItem("ft:shortcuts"));

  // More is a menu beside the button. While it is open K belongs to it, not to the track; Escape closes it.
  const more = card.getByRole("button", { name: "More", exact: true });
  await more.click();
  const menu = page.getByRole("menu", { name: "More" });
  const items = menu.getByRole("menuitem");
  await expect(items).toHaveText(["Next track", "Undo last decision", "Reply", "Download", "Add a note", "Move", "Copy link", "Details", "Report", "Delete"]);
  // It opens on its first item; the arrows wrap, Home and End jump to the ends.
  await expect(items.first()).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(items.nth(1)).toBeFocused();
  await page.keyboard.press("End");
  await expect(items.last()).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(items.first()).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(items.last()).toBeFocused();
  await page.keyboard.press("Home");
  await expect(items.first()).toBeFocused();
  // The arrows moved inside the menu only: the open track is the same one.
  await expect(card.locator('h2[id^="track-h-"]')).toHaveText(title);
  await page.keyboard.press("k");
  await expect(card.getByRole("button", { name: /Keep/ })).toHaveAttribute("aria-pressed", "false");
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(more).toBeFocused();
  // Its items go to what the page already has: the private note opens in the Sender card (owner, 18 Nov) with the
  // cursor in it, and Report opens Details.
  await more.click();
  await menu.getByRole("menuitem", { name: "Add a note" }).click();
  await expect(page.getByLabel("Private note, never sent to the sender")).toBeFocused();
  await more.click();
  await menu.getByRole("menuitem", { name: "Report" }).click();
  await expect(page.getByRole("group", { name: "Report this track" })).toBeVisible();
  // Details and Move go to the card's own controls. Tab closes the menu.
  await more.click();
  await menu.getByRole("menuitem", { name: "Details" }).click();
  await expect(card.locator("details[data-panel-details] summary")).toBeFocused();
  await more.click();
  await menu.getByRole("menuitem", { name: "Move" }).click();
  await expect(card.locator('[id^="move-"]')).toBeFocused();
  await more.click();
  await expect(items.first()).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(menu).toBeHidden();

  // Copy link copies this track's own Queue address on this site, nothing else.
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await more.click();
  await menu.getByRole("menuitem", { name: "Copy link" }).click();
  await expect(page.locator("[data-toast-region]").getByText(/^Link copied/)).toBeVisible();
  const copied = new URL(await page.evaluate(() => navigator.clipboard.readText()));
  expect(copied.origin).toBe(new URL(page.url()).origin);
  expect(copied.pathname).toBe("/dashboard/review");
  expect(copied.searchParams.get("t")).toMatch(/^\d+$/);

  // None of the keys pressed with a layer open saved a decision: the same track is still first and undecided.
  await page.reload();
  await expect(card.getByRole("heading", { level: 2 })).toHaveText(title);
  await expect(card.getByRole("button", { name: /Keep/ })).toHaveAttribute("aria-pressed", "false");

  // The BPM head sorts the rows on the page, up then down.
  const bpms = async () => (await list.locator('[role="row"][aria-current], [role="row"]:has(a)').evaluateAll((rows) => rows.map((r) => Number(r.querySelectorAll('[role="cell"]')[4]?.textContent)))).filter((n) => n > 0);
  const bpmHead = list.getByRole("columnheader", { name: "BPM" });
  // The page was just reloaded: a click before the head is hydrated does nothing.
  await hydrated(bpmHead.getByRole("button"));
  await bpmHead.getByRole("button").click();
  await expect(bpmHead).toHaveAttribute("aria-sort", "ascending");
  const up = await bpms();
  expect(up.length).toBeGreaterThan(1);
  expect(up).toEqual(up.toSorted((a, b) => a - b));
  await bpmHead.getByRole("button").click();
  await expect(bpmHead).toHaveAttribute("aria-sort", "descending");
  const down = await bpms();
  expect(down).toEqual(down.toSorted((a, b) => b - a));

  // A row plays its track: the floating bar comes up with it.
  await list.getByRole("link", { name: /^Play / }).first().click();
  await expect(page.locator("[data-player-bar]").getByRole("button", { name: /^Pause / })).toBeVisible();
});

test("phone: the hero card plays, More steps between tracks, a drag decides and a scroll does not", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 375, height: 812 });
  await logIn(page, "demo@floortest.test");
  await page.goto("/dashboard/review?view=queue&full=1");
  const card = page.locator("#review-card");
  const hero = card.locator("[data-hero-card]");
  const play = card.locator("[data-card-play]");
  // The track's own title: the More sheet has a heading of its own while it is open or closing.
  const heading = card.locator('h2[id^="track-h-"]');
  await expect(card.getByText(/^1 of \d+$/).locator("visible=true")).toBeVisible();
  await expect(card.getByRole("slider")).toHaveCount(0);
  await expect(card.locator("[data-hero-tag]")).toContainText("to play");

  // More and the two decision buttons are at least 44px; the card (the play button) sits clear above the decision.
  const more = card.getByRole("button", { name: "More", exact: true });
  const keepButton = card.getByRole("button", { name: /Keep/ });
  for (const b of [more, keepButton, card.getByRole("button", { name: /Not for me/ })]) {
    const box = (await b.boundingBox())!;
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
  }
  const face = (await hero.boundingBox())!;
  const keep = (await keepButton.boundingBox())!;
  expect(face.y + face.height).toBeLessThanOrEqual(keep.y);
  // The first screen holds all of it: the decision is above the tab bar without scrolling.
  expect(keep.y + keep.height).toBeLessThanOrEqual((await page.locator("[data-tabbar]").boundingBox())!.y);

  // On a phone More is a sheet, every row 44px or more. It steps between tracks; closing it puts focus back on More.
  const sheet = page.getByRole("menu", { name: "More" });
  const first = await heading.innerText();
  await more.click();
  await expect(sheet.getByRole("menuitem", { name: "Copy link" })).toBeVisible();
  // The box around the menu slides up; measured on its way, a 44px row can read a hair less.
  await sheet.evaluate((el) => Promise.all(el.closest(".desk-menu")!.getAnimations().map((a) => a.finished)).then(() => undefined));
  for (const b of await sheet.getByRole("menuitem").all()) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await sheet.getByRole("menuitem", { name: "Next track" }).click();
  await expect(heading).not.toHaveText(first);
  await expect(card.getByText(/^2 of \d+$/).locator("visible=true")).toBeVisible();
  await more.click();
  await sheet.getByRole("menuitem", { name: "Previous track" }).click();
  await expect(heading).toHaveText(first);
  await more.click();
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(more).toBeFocused();
  // An item picked from the sheet keeps focus where it sent it: the sheet closing doesn't pull it back to More.
  await more.click();
  await sheet.getByRole("menuitem", { name: "Add a note" }).click();
  await expect(sheet).toBeHidden();
  await expect(page.getByLabel("Private note, never sent to the sender")).toBeFocused();
  await more.click();
  await sheet.getByRole("menuitem", { name: "Reply" }).click();
  const reply = page.getByRole("dialog", { name: /^Reply to / });
  await expect(reply.getByRole("textbox", { name: /^Your reply to / })).toBeFocused();
  await expect(reply.getByRole("button", { name: "Send reply" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(reply).toBeHidden();
  await page.evaluate(() => window.scrollTo(0, 0));

  // A press that moves up or down is the page's scroll: it neither decides nor plays.
  const drag = async (dx: number, dy: number) => {
    const box = (await hero.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, { steps: 8 });
    await page.mouse.up();
  };
  await drag(6, 120);
  await expect(heading).toHaveText(first);
  await expect(play).toHaveAccessibleName(/^Play /);
  // A short sideways drag springs back and decides nothing.
  await drag(25, 0);
  await expect(heading).toHaveText(first);
  await expect(keepButton).toHaveAttribute("aria-pressed", "false");

  // Past the line to the right keeps the track, the same decision as the Keep button: the next track comes up and
  // the message, with its Undo, is drawn above the two buttons. Undo puts the track back, undecided.
  await drag(160, 4);
  await expect(heading).not.toHaveText(first);
  const message = card.locator("[data-queue-toasts] [data-toast]");
  await expect(message).toContainText("added to Prepare for set");
  const press = answerSent(page);
  await message.getByRole("button", { name: /^Undo/ }).click();
  await expect(heading).toHaveText(first);
  await (await press).response();
  await expect(keepButton).toHaveAttribute("aria-pressed", "false");

  // A tap on the card plays the track in the mini player; the card says so. A second tap pauses.
  await play.click();
  await expect(play).toHaveAccessibleName(/^Pause /);
  await expect(card.locator("[data-hero-tag]")).toHaveText("Playing");
  await expect(page.locator("[data-mini-player]")).toBeVisible();
  await play.click();
  await expect(play).toHaveAccessibleName(/^Play /);
});
