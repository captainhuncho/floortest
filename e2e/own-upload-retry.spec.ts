import type { Page, Route } from "@playwright/test";
import { expect, hydrated, logIn, test, wav } from "./fixtures";

/**
 * Adding your own tracks when an answer is lost: the list never sticks, a track that may be saved is never
 * called "not added", and trying again asks about the same upload instead of adding a second copy.
 */
const UNKNOWN = "We couldn't check whether your track was added. Try again. It won't be added twice.";
const FINISH = "**/api/music/upload/complete";
const START = "**/api/music/upload";

async function choose(page: Page, ...names: string[]) {
  await page.request.post(`http://127.0.0.1:${process.env.E2E_SCANNER_PORT || 3211}/__mode`, { data: {} });
  await logIn(page, "demo@floortest.test");
  await page.goto("/dashboard/projects");
  await page.waitForURL(/\?tab=projects$/);
  await hydrated(page.getByRole("button", { name: "Add", exact: true }));
  await page.getByLabel("Choose WAV or MP3 files to add").setInputFiles(names.map((name) => ({ name: `${name}.wav`, mimeType: "audio/wav", buffer: wav(2) })));
  await page.getByRole("checkbox", { name: /I own these recordings/ }).check();
}

/** The first matching request goes wrong; the later ones pass. */
async function firstTime(page: Page, url: string, wrong: (route: Route) => Promise<void>) {
  let first = true;
  await page.route(url, async (route) => {
    if (!first) return route.continue();
    first = false;
    await wrong(route);
  });
}

/** Starts and finished tracks, from the requests the page makes. */
function watch(page: Page) {
  const seen = { starts: 0, finished: [] as string[] };
  page.on("request", (r) => {
    if (r.method() !== "POST") return;
    if (r.url().endsWith("/api/music/upload")) seen.starts++;
    if (r.url().endsWith("/api/music/upload/complete")) seen.finished.push((r.postDataJSON() as { uploadId: string }).uploadId);
  });
  return seen;
}

const tracksCalled = async (page: Page, title: string) => {
  await page.goto("/dashboard/projects");
  return page.getByText(title, { exact: true });
};

test("the connection drops after the track was saved: the next file still goes, and trying again adds no second copy", async ({ page }) => {
  await choose(page, "Lost Answer One", "Lost Answer Two");
  const seen = watch(page);
  // The server finishes the upload; only its answer never reaches the page.
  await firstTime(page, FINISH, async (route) => (await route.fetch(), await route.abort("connectionreset")));
  await page.getByRole("button", { name: "Add 2 tracks" }).click();

  await expect(page.getByText(UNKNOWN)).toBeVisible();
  await expect(page.getByText("Added", { exact: true })).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Close" })).toBeEnabled();
  await expect(page.getByLabel("Title for Lost Answer One.wav")).toBeDisabled();

  await page.getByRole("button", { name: "Add 1 track" }).click();
  await expect(page.getByRole("button", { name: "All added" })).toBeVisible();
  expect(seen.starts, "no new upload for the first file").toBe(2);
  expect(seen.finished[2], "the same upload is asked about again").toBe(seen.finished[0]);
  await expect(await tracksCalled(page, "Lost Answer One")).toHaveCount(1);
});

test("an error page instead of an answer doesn't say nothing was added", async ({ page }) => {
  await choose(page, "Error Page");
  await firstTime(page, FINISH, async (route) => (await route.fetch(), await route.fulfill({ status: 504, contentType: "text/html", body: "<h1>Timed out</h1>" })));
  await page.getByRole("button", { name: "Add 1 track" }).click();
  await expect(page.getByText(UNKNOWN)).toBeVisible();
  await expect(page.getByText(/nothing was added/)).toHaveCount(0);
  await page.getByRole("button", { name: "Add 1 track" }).click();
  await expect(page.getByRole("button", { name: "All added" })).toBeVisible();
  await expect(await tracksCalled(page, "Error Page")).toHaveCount(1);
});

test("the connection drops as an upload starts: it says so, and trying again adds the track", async ({ page }) => {
  await choose(page, "Lost Start");
  await firstTime(page, START, (route) => route.abort("connectionreset"));
  await page.getByRole("button", { name: "Add 1 track" }).click();
  await expect(page.getByText("Couldn't start the upload.")).toBeVisible();
  await page.getByRole("button", { name: "Add 1 track" }).click();
  await expect(page.getByRole("button", { name: "All added" })).toBeVisible();
});

test("an upload that has expired by the second try starts again by itself", async ({ page }) => {
  await choose(page, "Expired Retry");
  const seen = watch(page);
  let asks = 0;
  await page.route(FINISH, (route) => {
    asks++;
    if (asks === 1) return route.abort("connectionreset");
    if (asks === 2) return route.fulfill({ status: 410, json: { error: "This upload took too long and expired. Upload the track again." } });
    return route.continue();
  });
  await page.getByRole("button", { name: "Add 1 track" }).click();
  await expect(page.getByText(UNKNOWN)).toBeVisible();
  await page.getByRole("button", { name: "Add 1 track" }).click();
  await expect(page.getByRole("button", { name: "All added" })).toBeVisible();
  expect(seen.starts).toBe(2);
});

test("going offline right after the track was saved keeps the list, and trying again once back adds no second copy", async ({ page, context }) => {
  await choose(page, "Offline After Save");
  const seen = watch(page);
  await firstTime(page, FINISH, async (route) => {
    await route.fetch();
    await context.setOffline(true);
    await route.abort("internetdisconnected");
  });
  await page.getByRole("button", { name: "Add 1 track" }).click();
  await expect(page.getByText(UNKNOWN)).toBeVisible();
  // Long enough for a page load to have replaced the list, had one started.
  await page.waitForTimeout(2000);
  await expect(page.getByText(UNKNOWN)).toBeVisible();
  await expect(page.getByLabel("Title for Offline After Save.wav")).toBeDisabled();

  await context.setOffline(false);
  await page.getByRole("button", { name: "Add 1 track" }).click();
  await expect(page.getByRole("button", { name: "All added" })).toBeVisible();
  expect(seen.starts, "the file isn't sent again").toBe(1);
  await expect(await tracksCalled(page, "Offline After Save")).toHaveCount(1);
});

for (const [what, answer] of [
  ["a cut-off answer", { status: 200, contentType: "application/json", body: '{"id":' }],
  ["another page's answer", { status: 200, contentType: "text/html", body: "<h1>Sign in to the Wi-Fi</h1>" }],
  ["an empty answer", { status: 500, contentType: "application/json", body: "null" }],
  ["an error that isn't text", { status: 400, contentType: "application/json", body: '{"error":{"code":1}}' }],
] as const)
  test(`${what} is never taken as added, and trying again adds no second copy`, async ({ page }) => {
    const title = `Odd ${what}`;
    await choose(page, title);
    const seen = watch(page);
    await firstTime(page, FINISH, async (route) => (await route.fetch(), await route.fulfill(answer)));
    await page.getByRole("button", { name: "Add 1 track" }).click();
    await expect(page.getByText(UNKNOWN)).toBeVisible();
    await expect(page.getByText("Added", { exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "Add 1 track" }).click();
    await expect(page.getByRole("button", { name: "All added" })).toBeVisible();
    expect(seen.starts, "the file isn't sent again").toBe(1);
    await expect(await tracksCalled(page, title)).toHaveCount(1);
  });

/** From now on refreshing the page fails, so a refresh would become a full page load and lose the list. */
async function refreshesFail(page: Page) {
  await page.route("**/dashboard/projects**", (route) => {
    const h = route.request().headers();
    return h.rsc && !h["next-router-prefetch"] ? route.fulfill({ status: 500, contentType: "text/html", body: "<h1>Down</h1>" }) : route.continue();
  });
}

for (const [status, error] of [
  [500, "The file arrived but couldn't be saved, so nothing was added. Upload it again."],
  [401, "Sign in again."],
  [403, "Only the owner or an A&R / Admin can add tracks here."],
] as const)
  test(`a ${status} with the server's own words at the finish keeps the list, the message and the same upload`, async ({ page }) => {
    const title = `Told ${status}`;
    await choose(page, title);
    const seen = watch(page);
    await firstTime(page, FINISH, (route) => route.fulfill({ status, json: { error } }));
    await refreshesFail(page);
    await page.getByRole("button", { name: "Add 1 track" }).click();
    await expect(page.getByText(error)).toBeVisible();
    // Long enough for a page load to have replaced the list, had one started.
    await page.waitForTimeout(2000);
    await expect(page.getByText(error)).toBeVisible();
    await expect(page.getByLabel(`Title for ${title}.wav`)).toBeDisabled();
    await page.unroute("**/dashboard/projects**");
    await page.getByRole("button", { name: "Add 1 track" }).click();
    await expect(page.getByRole("button", { name: "All added" })).toBeVisible();
    expect(seen.starts, "the file isn't sent again").toBe(1);
    expect(seen.finished[1]).toBe(seen.finished[0]);
    await expect(await tracksCalled(page, title)).toHaveCount(1);
  });

test("an error page as a later file starts keeps the list, and the first file's upload and message", async ({ page }) => {
  await choose(page, "Earlier File", "Later File");
  const seen = watch(page);
  await firstTime(page, FINISH, async (route) => (await route.fetch(), await route.abort("connectionreset")));
  let starts = 0;
  await page.route(START, (route) => (++starts === 2 ? route.fulfill({ status: 404, contentType: "text/html", body: "<h1>Not here</h1>" }) : route.continue()));
  await refreshesFail(page);
  await page.getByRole("button", { name: "Add 2 tracks" }).click();
  await expect(page.getByText("Couldn't start the upload.")).toBeVisible();
  await page.waitForTimeout(2000);
  await expect(page.getByText(UNKNOWN)).toBeVisible();
  await expect(page.getByText("Couldn't start the upload.")).toBeVisible();
  await expect(page.getByLabel("Title for Earlier File.wav")).toBeDisabled();
  await page.unroute("**/dashboard/projects**");
  await page.getByRole("button", { name: "Add 2 tracks" }).click();
  await expect(page.getByRole("button", { name: "All added" })).toBeVisible();
  expect(seen.finished[1], "the same upload is asked about again").toBe(seen.finished[0]);
  for (const title of ["Earlier File", "Later File"]) await expect(await tracksCalled(page, title)).toHaveCount(1);
});

test("a track waiting for its check says it's being prepared", async ({ page }) => {
  await choose(page, "Waiting Track");
  const held = { status: 202, json: { held: true, message: "" } };
  await firstTime(page, FINISH, (route) => route.fulfill(held));
  await page.getByRole("button", { name: "Add 1 track" }).click();
  await expect(page.getByText("Preparing… It appears here once it's added.")).toBeVisible();
});
