import { expect, logIn, test, wav } from "./fixtures";

test("a personal preview uses only the local file and Contacts keeps the reply with that track", async ({ page }) => {
  test.slow();
  const title = `Personal mix ${Date.now()}`;
  const message = `Opening edit for ${title}`;
  await logIn(page, "sender@floortest.test");
  await page.goto("/dashboard/send?to=maxwell");
  await page.getByLabel("Choose WAV or MP3 files").setInputFiles({ name: "preview.wav", mimeType: "audio/wav", buffer: wav(36) });
  // Wait until the file is read (length and BPM shown), so typing isn't undone when its details fill in.
  await expect(page.getByText(/WAV · \d+:\d+/)).toBeVisible();
  await page.getByRole("textbox", { name: "Title", exact: true }).fill(title);
  await page.getByLabel("Artist").fill("E2E Artist");
  // Genre, mix, release and AI are tap choices: buttons, named by their full wording.
  await page.getByRole("group", { name: /^Genre/ }).getByRole("button").first().click();
  await page.getByRole("group", { name: /^Mix/ }).getByRole("button", { name: "Mixed, not mastered" }).click();
  await page.getByRole("group", { name: /^Release/ }).getByRole("button", { name: "Unreleased" }).click();
  await page.getByRole("group", { name: /^AI use/ }).getByRole("button", { name: "None", exact: true }).click();
  await page.getByRole("button", { name: /Add a message/ }).click();
  await page.getByLabel(/Message for/).fill(message);
  await page.getByRole("button", { name: /^Send to / }).click();
  // Generous: on a cold dev build the first upload compiles the whole send path.
  await expect(page.getByText(/Your receipt is on its way to/)).toBeVisible({ timeout: 180_000 });
  await expect(page.getByRole("button", { name: `Play original of ${title}` })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("link", { name: "Play your original in Sent" }).click();
  await expect(page.getByRole("heading", { name: "Everything you've sent" })).toBeVisible();
  const play = page.getByRole("button", { name: `Play original of ${title}` });
  await expect(play).toBeVisible();
  const row = page.getByRole("listitem").filter({ has: play });
  const receipt = await row.getByRole("link").getAttribute("href");
  await expect(row.getByRole("link")).toContainText("Delivered");
  await play.click();
  const pause = page.getByRole("button", { name: `Pause original of ${title}` });
  await expect(pause).toBeVisible();
  await expect(page.locator('audio[src^="blob:"]')).toHaveCount(1);
  await pause.click();
  await page.getByLabel(`Seek original of ${title}`).fill("31");
  await play.click();
  await expect(pause).toBeVisible();
  await expect.poll(() => page.locator('audio[src^="blob:"]').evaluate((el: HTMLAudioElement) => el.currentTime)).toBeGreaterThan(31);
  await pause.click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.reload();
  await expect(page.getByRole("link").filter({ hasText: title })).toContainText("Delivered");
  await expect(play).toHaveCount(0);
  await page.goto(receipt!);
  await expect(page.getByRole("button", { name: /Play original/ })).toHaveCount(0);

  await page.context().clearCookies({ name: /session/ });
  await logIn(page, "demo@floortest.test");
  await page.goto("/dashboard/contacts?tab=messages");
  await page.getByRole("link").filter({ hasText: message }).first().click();
  await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
  const contact = new URL(page.url()).pathname;
  await page.goto(contact);
  await page.getByRole("link").filter({ hasText: message }).first().click();
  const thread = page.getByRole("list", { name: "Track conversation" });
  await expect(thread.getByText(message)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await expect(page.getByRole("tab", { name: "Private note" })).toHaveCount(0);
  const feedback = `Great intro on ${title}`;
  await page.getByRole("textbox", { name: /Message to/ }).fill(feedback);
  await page.getByRole("button", { name: "Send email" }).click();
  await expect(thread.getByText(feedback)).toBeVisible({ timeout: 30000 });
});
