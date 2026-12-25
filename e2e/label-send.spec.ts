import { expect, logIn, QUEUE_SIZE, test, wav } from "./fixtures";

/**
 * Send rules by receiver type (Research brief, owner 15 Nov): a sender to a label desk picks Evaluation only (the
 * default) or OK to play, and the label's desk shows which. An evaluation-only track is held back from the played-out
 * pick page by name. Luna Label and Lou Sender are e2e-only seed accounts (scripts/seed.ts, SEED_SHARING).
 */
test.describe.configure({ mode: "serial" });

const stamp = Date.now().toString(36);
// Unique per repeat too (--repeat-each), so each run's tracks are its own.
const EVAL = () => `Label Eval ${stamp}-${test.info().repeatEachIndex}`;
const OK = () => `Label Play ${stamp}-${test.info().repeatEachIndex}`;

async function send(page: import("@playwright/test").Page, title: string, play: "Evaluation only" | "OK to play", dropOnce = false) {
  await page.goto("/dashboard/send?to=lunalabel");
  await page.getByLabel("Choose WAV or MP3 files").setInputFiles({ name: `${title}.wav`, mimeType: "audio/wav", buffer: wav(4) });
  await expect(page.getByText(/WAV · \d+:\d+/)).toBeVisible({ timeout: 60_000 });
  await page.getByRole("textbox", { name: "Title", exact: true }).fill(title);
  await page.getByLabel("Artist").fill("Lou Sender");
  const genre = page.getByRole("combobox", { name: "Genre" });
  if (await genre.count()) await genre.selectOption({ index: 1 });
  else await page.getByRole("group", { name: /^Genre/ }).getByRole("button").first().click();
  await page.getByRole("group", { name: /^Mix/ }).getByRole("button", { name: "Mixed, not mastered" }).click();
  await page.getByRole("group", { name: /^Release/ }).getByRole("button", { name: "Unreleased" }).click();
  await page.getByRole("group", { name: /^AI use/ }).getByRole("button", { name: "None", exact: true }).click();
  const choice = page.getByRole("group", { name: /^Sending to a label/ });
  // Evaluation only is the default; the sender has to choose OK to play.
  await expect(choice.getByRole("button", { name: "Evaluation only" })).toHaveAttribute("aria-pressed", "true");
  if (play === "OK to play") await choice.getByRole("button", { name: "OK to play" }).click();
  await expect(choice.getByRole("button", { name: play })).toHaveAttribute("aria-pressed", "true");
  const sendButton = page.getByRole("button", { name: /^Send to / });
  if (dropOnce) {
    // A refused finish keeps the form, its answers and the reason on screen; no result card.
    const message = "The upload didn't finish. Press Send again.";
    await page.route("**/api/submit/lunalabel/complete", (route) => route.fulfill({ status: 422, json: { error: message } }), { times: 1 });
    await sendButton.click();
    await expect(page.getByRole("alert").filter({ hasText: message })).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole("textbox", { name: "Title", exact: true })).toHaveValue(title);
    await expect(page.getByRole("region", { name: "Sent", exact: true })).toHaveCount(0);
  }
  await sendButton.click();
  // The form closes and the result takes its place, with the page and the cursor on its heading.
  const result = page.getByRole("region", { name: "Sent", exact: true });
  await expect(result.getByText(title)).toBeVisible({ timeout: 180_000 });
  await expect(result.getByText(/ has it\. Your receipt shows when it's played, downloaded or replied to\.$/)).toBeVisible();
  const heading = result.getByRole("heading", { name: "Sent", exact: true });
  await expect(heading).toBeFocused();
  await expect(heading).toBeInViewport();
  await expect(page.locator('section[aria-label^="Your track for"]')).toHaveCount(0);
  await expect(result.getByRole("link", { name: "Open your receipt" })).toHaveAttribute("href", /^\/receipt\//);
  expect(page.url()).not.toContain("receipt");
}

test("a signed-in sender picks Evaluation only or OK to play when sending to a label", async ({ page }) => {
  test.slow();
  await logIn(page, "label-sender@floortest.test");
  await page.setViewportSize({ width: 390, height: 844 });
  await send(page, EVAL(), "Evaluation only", true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  // Send another starts again with an empty field, and the finished send is gone from the page.
  await page.getByRole("button", { name: "Send another", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Send to" })).toBeFocused();
  await expect(page.getByRole("textbox", { name: "Send to" })).toHaveValue("");
  await expect(page.getByRole("link", { name: "Open your receipt" })).toHaveCount(0);
  await page.setViewportSize({ width: 1280, height: 800 });
  await send(page, OK(), "OK to play");
  await page.getByRole("link", { name: "Open your receipt" }).click();
  await expect(page).toHaveURL(/\/receipt\//);
});

test("the label's desk shows each choice, and the pick page holds back the evaluation-only track", async ({ page }) => {
  test.slow();
  await logIn(page, "label@floortest.test");
  for (const [title, chip] of [[EVAL(), "Evaluation only: ask before playing it out"], [OK(), "OK to play"]] as const) {
    await page.setViewportSize(QUEUE_SIZE);
    // The queue view's review card shows the choice; searching by title opens that track's card.
    // Under a full run the list can trail the tab counts by a moment, so the search is loaded again until the card shows.
    await expect(async () => {
      await page.goto(`/dashboard/review?view=queue&full=1&q=${encodeURIComponent(title)}`);
      await expect(page.getByRole("complementary", { name: "Review" }).getByText(title).first()).toBeVisible({ timeout: 5_000 });
    }).toPass({ timeout: 60_000 });
    await expect(page.getByText(chip, { exact: true }).locator("visible=true").first()).toBeVisible();
    // Keep it and let the save finish (the card clears at once, before the save lands), then find it under Kept.
    // A click that lands before the page is ready does nothing, so the whole step is tried again.
    const card = page.getByRole("complementary", { name: "Review" });
    await expect(async () => {
      await page.goto(`/dashboard/review?view=queue&full=1&q=${encodeURIComponent(title)}`);
      const keep = card.getByRole("button", { name: /^Keep/ });
      if (await keep.isVisible()) {
        // The Keep save itself, not any POST: the reply box loads its templates with a POST of its own, and going on
        // when that one answers would leave the page before the save lands.
        const saved = page.waitForResponse((r) => r.request().method() === "POST" && (r.request().postData() ?? "").includes('"kept"'), { timeout: 10_000 });
        await keep.click();
        await saved;
      }
      await page.goto(`/dashboard/review?view=queue&full=1&s=kept&q=${encodeURIComponent(title)}`);
      await expect(card.getByText(title).first()).toBeVisible({ timeout: 5_000 });
    }).toPass({ timeout: 90_000 });
  }
  await page.goto("/dashboard/played-out");
  await expect(page.getByText(new RegExp(`Not listed: .*${EVAL()}`))).toBeVisible();
  await expect(page.getByText(OK()).locator("visible=true").first()).toBeVisible();
});
