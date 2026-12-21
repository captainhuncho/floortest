import { expect, hydrated, logIn, test, wav } from "./fixtures";

test("Send starts with a recipient and protects an attached track when switching to Sent", async ({ page }) => {
  test.slow();
  await logIn(page, "sender@floortest.test");
  await page.goto("/dashboard/send");
  const field = page.locator("#send-to");
  const files = page.getByLabel("Choose WAV or MP3 files");
  await hydrated(field);
  await expect(page.getByText("floortest.app/", { exact: true })).toBeVisible();
  await expect(files).toHaveCount(0);
  for (const width of [1440, 834, 390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(field).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
  await field.fill("https://floortest.app/maxwell/?from=test");
  await expect(field).toHaveValue("maxwell");
  await field.press("Enter");
  await expect(files).toHaveCount(1);
  await page.getByRole("button", { name: "Change", exact: true }).click();
  await expect(field).toBeFocused();
  await expect(files).toHaveCount(0);
  await field.fill("maxwell");
  await page.getByRole("button", { name: /^Add tracks for/ }).click();
  await files.setInputFiles({ name: "draft.wav", mimeType: "audio/wav", buffer: wav(36) });
  const draft = page.getByText(/WAV · \d+:\d+/);
  await expect(draft).toBeVisible();
  const sent = page.getByRole("navigation", { name: "Music delivery" }).getByRole("button", { name: "Sent" });
  await sent.click();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(draft).toBeVisible();
  await sent.click();
  await page.getByRole("button", { name: "Leave draft" }).click();
  await expect(page.getByRole("heading", { name: "Everything you've sent" })).toBeVisible();
});
