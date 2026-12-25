import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Page } from "@playwright/test";
import { answerSent, expect, test, wav, signUp } from "./fixtures";

/**
 * The money path, in a real browser: a sender signs up (and can't send until the email is confirmed);
 * a confirmed sender sends a WAV to the demo receiver's link;
 * the receiver finds it in the Queue, keeps it, and downloads it from Prepare as a named folder.
 */
test.describe.configure({ mode: "serial" });

const stamp = Date.now().toString(36);
const sender = { first: "Eddie", last: "Tester", handle: `e2e${stamp}`, email: `e2e+${stamp}@example.test`, password: "Correct-Horse-Battery-77" };
const title = `E2E Track ${stamp}`;

function wavFile() {
  const file = path.join(os.tmpdir(), `${title}.wav`);
  fs.writeFileSync(file, wav());
  return file;
}

async function logIn(page: Page, email: string, password: string) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByRole("textbox", { name: "Password" }).fill(password);
  await page.getByRole("button", { name: "Log in" }).click();
  await page.waitForURL(/\/dashboard\//);
}

test("a new sender signs up", async ({ page }) => {
  await signUp(page, { kind: "Producer / DJ", first: sender.first, last: sender.last, handle: sender.handle, email: sender.email, password: sender.password });
  await expect(page.getByRole("heading", { level: 1 })).toContainText(sender.first);
  // Until the email is confirmed, a send from the account is refused before any upload.
  const refused = await page.request.post("/api/submit/maxwell", { data: { asAccount: true, title: "x", artist: "x", genre: "House", fileName: "x.wav", size: 1000, release_status: "unsigned", mix_status: "mastered", ai_use: "none" } });
  expect(refused.status()).toBe(403);
});

test("the sender sends a WAV to the receiver's link", async ({ page }) => {
  // The first upload compiles the whole send path on a cold dev build, and other sessions' runs can load the machine:
  // it timed out twice on 29 Oct at the 90 s default, so this test gets three times that.
  test.slow();
  await logIn(page, "sender@floortest.test", "floortest-demo");
  await page.goto("/dashboard/send?to=maxwell");
  await page.getByLabel("Choose WAV or MP3 files").setInputFiles(wavFile());
  // Wait until the file is read (length and BPM shown), so typing isn't undone when its details fill in.
  await expect(page.getByText(/WAV · \d+:\d+/)).toBeVisible();
  await page.getByRole("textbox", { name: "Title", exact: true }).fill(title);
  await page.getByLabel("Artist").fill("E2E Artist");
  // Genre, mix, release and AI are tap choices: buttons, named by their full wording.
  await page.getByRole("group", { name: /^Genre/ }).getByRole("button").first().click();
  await page.getByRole("group", { name: /^Mix/ }).getByRole("button", { name: "Mixed, not mastered" }).click();
  await page.getByRole("group", { name: /^Release/ }).getByRole("button", { name: "Unreleased" }).click();
  await page.getByRole("group", { name: /^AI use/ }).getByRole("button", { name: "None", exact: true }).click();
  await page.getByRole("button", { name: /^Send to / }).click();
  // Generous: on a cold dev build the first upload compiles the whole send path.
  await expect(page.getByRole("link", { name: "Open your receipt" })).toBeVisible({ timeout: 180_000 });
  await page.getByRole("navigation", { name: "Music delivery" }).getByRole("button", { name: "Sent" }).click();
  await expect(page.getByRole("listitem").filter({ hasText: title }).first()).toBeVisible();
  await page.getByRole("navigation", { name: "Music delivery" }).getByRole("link", { name: "Send" }).click();
  const recent = page.getByRole("region", { name: "Recent", exact: true });
  await expect(recent.getByRole("button").first()).toContainText("/maxwell");
  await recent.getByRole("button").first().click();
  await expect(page.getByLabel("Choose WAV or MP3 files")).toHaveCount(1);
});

test("the receiver keeps it and downloads it from Prepare for set", async ({ page }) => {
  await logIn(page, "demo@floortest.test", "floortest-demo");
  await page.goto("/dashboard/review?view=list");
  const row = page.getByText(title).locator("visible=true").first();
  await expect(row).toBeVisible();
  await row.click();
  const press = answerSent(page);
  await page.getByRole("button", { name: /^Keep/ }).locator("visible=true").first().click();
  await (await press).response();
  await page.goto("/dashboard/prepare");
  await expect(page.getByText(title).locator("visible=true").first()).toBeVisible();
  await page.getByRole("button", { name: "Download crate" }).click();
  // The sheet: a folder name, three choices (files with a playlist is the default), one download button. Counted inside
  // the sheet only: the one-time feedback ask (its own Type radios) can be on the page by now.
  const sheet = page.getByRole("dialog", { name: "Download crate" });
  await expect(sheet.getByRole("radio")).toHaveCount(3);
  await expect(sheet.getByRole("radio", { name: /^Tracks \+ playlist/ })).toBeChecked();
  await sheet.getByLabel("Folder name").fill("E2E Set");
  const [download] = await Promise.all([page.waitForEvent("download"), sheet.getByRole("link", { name: /^Download \d+ tracks?$/ }).click()]);
  expect(download.suggestedFilename()).toBe("E2E Set.zip");
  const zip = await download.path();
  expect(fs.statSync(zip).size).toBeGreaterThan(200_000); // the WAV went in whole
});
