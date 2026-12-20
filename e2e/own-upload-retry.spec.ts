import type { Page, Route } from "@playwright/test";
import { expect, hydrated, logIn, test, wav } from "./fixtures";

/**
 * Adding your own tracks when an answer is lost: the list never sticks, a track that may be saved is never
 * called "not added", and trying again asks about the same upload instead of adding a second copy.
 */
const UNKNOWN = "We couldn't check whether your track was added. Try again. It won't be added twice.";
const PREPARING = "Preparing… It appears here once it's added.";
const FINISH = "**/api/music/upload/complete";
const START = "**/api/music/upload";

// These tests add more tracks than the Free plan holds, so they take turns on two desks whose Projects no other test uses.
const DESKS = ["label@floortest.test", "label-sender@floortest.test"];
let turn = 0;

async function choose(page: Page, ...names: string[]) {
  await page.request.post(`http://127.0.0.1:${process.env.E2E_SCANNER_PORT || 3211}/__mode`, { data: {} });
  await logIn(page, DESKS[turn++ % DESKS.length]);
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
  await expect(page.getByRole("status").filter({ hasText: /^Added$/ })).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Close", exact: true })).toBeEnabled();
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

test("the connection drops while a file is on its way: trying again names the cut-off upload, and adds one track", async ({ page }) => {
  await choose(page, "Cut Off Partway");
  const starts: { replaces?: string }[] = [];
  const ids: string[] = [];
  page.on("request", (r) => void (r.method() === "POST" && r.url().endsWith("/api/music/upload") && starts.push(r.postDataJSON() as { replaces?: string })));
  page.on("response", async (r) => {
    if (r.request().method() === "POST" && r.url().endsWith("/api/music/upload")) ids.push(((await r.json()) as { uploadId: string }).uploadId);
  });
  await firstTime(page, "**/api/storage/upload**", (route) => route.abort("connectionreset"));
  await page.getByRole("button", { name: "Add 1 track" }).click();
  await expect(page.getByText("The upload didn't go through. Check your connection and try again.")).toBeVisible();
  await page.getByRole("button", { name: "Add 1 track" }).click();
  await expect(page.getByRole("button", { name: "All added" })).toBeVisible();
  expect(starts).toHaveLength(2);
  expect(starts[0].replaces, "nothing to replace the first time").toBeUndefined();
  expect(starts[1].replaces).toBe(ids[0]);
  await expect(await tracksCalled(page, "Cut Off Partway")).toHaveCount(1);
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
  await choose(page, "Waiting Track", "Added Beside It");
  const held = { status: 202, json: { held: true, message: "" } };
  await firstTime(page, FINISH, (route) => route.fulfill(held));
  await page.getByRole("button", { name: "Add 2 tracks" }).click();
  await expect(page.getByText(PREPARING)).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: /^Added$/ })).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Preparing…", exact: true }), "not every track is added yet").toBeDisabled();
  await expect(page.getByRole("button", { name: "All added" })).toHaveCount(0);
});

test("closing the panel keeps a track that may be added already: opening it again and pressing Add makes no second copy", async ({ page }) => {
  await choose(page, "Closed Then Opened", "Plainly Added");
  const seen = watch(page);
  await firstTime(page, FINISH, async (route) => (await route.fetch(), await route.abort("connectionreset")));
  await page.getByRole("button", { name: "Add 2 tracks" }).click();
  await expect(page.getByText(UNKNOWN)).toBeVisible();
  await expect(page.getByRole("button", { name: "Add 1 track" })).toBeVisible();
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await expect(page.getByText(UNKNOWN)).toHaveCount(0);

  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByRole("menuitem", { name: /Import/ }).click();
  await expect(page.getByText(UNKNOWN)).toBeVisible();
  await expect(page.getByLabel("Title for Closed Then Opened.wav")).toBeDisabled();
  await expect(page.getByLabel("Title for Plainly Added.wav"), "one that's surely added is gone from the list").toHaveCount(0);
  await page.getByRole("button", { name: "Add 1 track" }).click();
  await expect(page.getByRole("button", { name: "All added" })).toBeVisible();
  expect(seen.starts, "the file isn't sent again").toBe(2);
  expect(seen.finished[2], "the same upload is asked about again").toBe(seen.finished[0]);
  await expect(await tracksCalled(page, "Closed Then Opened")).toHaveCount(1);
});

/** One track that's waiting for its check, then the panel closed and opened again from the menu. */
async function closedWhilePreparing(page: Page, title: string) {
  await choose(page, title);
  const seen = watch(page);
  await firstTime(page, FINISH, (route) => route.fulfill({ status: 202, json: { held: true, message: "" } }));
  await page.getByRole("button", { name: "Add 1 track" }).click();
  await expect(page.getByText(PREPARING)).toBeVisible();
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await expect(page.getByText(PREPARING)).toHaveCount(0);
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByRole("menuitem", { name: /Import/ }).click();
  return seen;
}

test("closing the panel keeps a track that's being prepared, and nothing is sent again", async ({ page }) => {
  const seen = await closedWhilePreparing(page, "Closed While Preparing");
  await expect(page.getByText(PREPARING)).toBeVisible();
  await expect(page.getByLabel("Title for Closed While Preparing.wav")).toBeDisabled();
  await expect(page.getByRole("button", { name: "Preparing…", exact: true })).toBeDisabled();
  expect(seen.starts).toBe(1);
  expect(seen.finished).toHaveLength(1);
});

test("a folder dropped beside a track that's being prepared still gets its own project", async ({ page }) => {
  await closedWhilePreparing(page, "Prepared Beside A Folder");
  await expect(page.getByText(PREPARING)).toBeVisible();
  // A scripted drop has no real folder, so the browser's own folder reader is stood in for.
  const dt = await page.evaluateHandle((b64) => {
    const file = new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], "Inside The Folder.wav", { type: "audio/wav" });
    const inside = { name: file.name, isFile: true, isDirectory: false, file: (ok: (f: File) => void) => ok(file) };
    const folder = () => {
      const batches = [[inside], []];
      return { name: "Dropped Beside", isFile: false, isDirectory: true, createReader: () => ({ readEntries: (ok: (b: unknown[]) => void) => ok(batches.shift() ?? []) }) };
    };
    DataTransferItem.prototype.webkitGetAsEntry = folder as unknown as DataTransferItem["webkitGetAsEntry"];
    const t = new DataTransfer();
    t.items.add(file);
    return t;
  }, wav(2).toString("base64"));
  await page.dispatchEvent("main", "drop", { dataTransfer: dt });
  await expect(page.getByRole("heading", { name: "New project: Dropped Beside" })).toBeVisible();
  const start = page.waitForRequest((q) => q.method() === "POST" && q.url().endsWith("/api/music/upload"));
  // The box may be ticked still: closing the panel keeps it.
  await page.getByRole("checkbox", { name: /I own these recordings/ }).check();
  await page.getByRole("button", { name: "Add 1 track" }).click();
  expect((await start).postDataJSON(), "the dropped track goes to the new project").toMatchObject({ fileName: "Inside The Folder.wav", folderId: expect.any(Number) });
  await expect(page.getByRole("status").filter({ hasText: /^Added$/ })).toHaveCount(1);
  // The next drop starts a fresh list: the added row goes, the one still being prepared stays.
  await page.dispatchEvent("main", "drop", { dataTransfer: dt });
  await expect(page.getByRole("button", { name: "Add 1 track" })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: /^Added$/ })).toHaveCount(0);
  await expect(page.getByText(PREPARING)).toBeVisible();
});

test("a file refused on the second try shows the server's words and isn't sent again in the same press", async ({ page }) => {
  await choose(page, "Refused Retry");
  const seen = watch(page);
  const error = "Your file never arrived. Upload it again.";
  let asks = 0;
  await page.route(FINISH, (route) => {
    asks++;
    if (asks === 1) return route.abort("connectionreset");
    if (asks === 2) return route.fulfill({ status: 400, json: { error } });
    return route.continue();
  });
  const add = page.getByRole("button", { name: "Add 1 track" });
  await add.click();
  await expect(page.getByText(UNKNOWN)).toBeVisible();
  await add.click();
  await expect(page.getByText(error)).toBeVisible();
  await expect(add).toBeEnabled();
  expect(seen.starts, "not sent again in that press").toBe(1);
  await add.click();
  await expect(page.getByRole("button", { name: "All added" })).toBeVisible();
  expect(seen.starts, "the next press starts fresh").toBe(2);
});

test("two presses before the screen changes start one upload", async ({ page }) => {
  await choose(page, "Pressed Twice");
  const seen = watch(page);
  await page.getByRole("button", { name: "Add 1 track" }).evaluate((b: HTMLButtonElement) => (b.click(), b.click()));
  await expect(page.getByRole("button", { name: "All added" })).toBeVisible();
  expect(seen.starts).toBe(1);
  await expect(await tracksCalled(page, "Pressed Twice")).toHaveCount(1);
});

test("details read from the file after the row was sent don't change what it shows", async ({ page }) => {
  // The tag reader loads on first use; until it has, the name's "Artist - Title" isn't split either.
  // Its small "_lib_core_" part comes with the page itself, so that one is let through.
  const READER = /music-metadata(?!_lib_core_)/;
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  let asked = false;
  await page.route(READER, async (route) => ((asked = true), await held, await route.continue()));
  await choose(page, "Nova - Late Details");
  const title = page.getByLabel("Title for Nova - Late Details.wav");
  await expect.poll(() => asked).toBe(true);
  await page.getByRole("button", { name: "Add 1 track" }).click();
  await expect(page.getByRole("button", { name: "All added" })).toBeVisible();
  const loaded = page.waitForResponse(READER);
  release();
  await loaded;
  await page.waitForTimeout(1000);
  await expect(title).toHaveValue("Nova - Late Details");
  await expect(page.getByLabel("Artist for Nova - Late Details.wav")).toHaveValue("");
  await expect(await tracksCalled(page, "Nova - Late Details")).toHaveCount(1);
});
