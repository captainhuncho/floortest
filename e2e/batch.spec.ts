import { expect, QUEUE_SIZE, test, wav } from "./fixtures";

/** Batch actions in the List view, on the seeded receiver's own tracks: decide, move and delete several at once. */
test("select tracks in the list and act on them together", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Email").fill("demo@floortest.test");
  await page.getByRole("textbox", { name: "Password" }).fill("floortest-demo");
  await page.getByRole("button", { name: "Log in" }).click();
  await page.waitForURL(/\/dashboard\//);
  await page.goto("/dashboard/review?view=list&s=all");

  const pick = async (...names: string[]) => {
    await page.getByRole("button", { name: "Select", exact: true }).click();
    for (const n of names) await page.getByRole("checkbox", { name: `Select ${n}` }).check();
  };
  const bar = page.getByRole("region", { name: "Selected tracks" });
  const toast = (text: string | RegExp) => expect(page.getByText(text).first()).toBeVisible();

  // Lagoon Drive already has Not for me. Only Coastline changes, then both return to Needs review.
  await pick("Lagoon Drive by Kojo Tetteh", "Coastline (Dub) by Ama Mensah");
  await expect(bar).toContainText("2 selected");
  await bar.getByRole("button", { name: "Not for me" }).click();
  await toast("1 track: Not for me");
  await pick("Lagoon Drive by Kojo Tetteh", "Coastline (Dub) by Ama Mensah");
  await bar.getByRole("button", { name: "Needs review" }).click();
  await toast("2 tracks back in Needs review");

  // Move both into another collection.
  await pick("Lagoon Drive by Kojo Tetteh", "Coastline (Dub) by Ama Mensah");
  await bar.getByRole("button", { name: "Move to…" }).click();
  await page.getByRole("dialog", { name: "Move to" }).getByRole("button", { name: "Villagers callout" }).click();
  await toast(/Moved \d tracks? to Villagers callout/);

  // Download the selection as one ZIP (only your own tracks; a stranger's id in the link is ignored).
  await pick("Lagoon Drive by Kojo Tetteh", "Coastline (Dub) by Ama Mensah");
  const href = await bar.getByRole("link", { name: "Download" }).getAttribute("href");
  const zip = await page.request.get(href!);
  expect(zip.status()).toBe(200);
  expect(zip.headers()["content-type"]).toBe("application/zip");
  expect((await page.request.get("/api/export?ids=999999&files=1")).status()).toBe(400);

  // Delete asks first; Cancel changes nothing, then Delete removes both.
  await bar.getByRole("button", { name: "Delete" }).click();
  const ask = page.getByRole("dialog", { name: "Delete 2 tracks?" });
  await ask.getByRole("button", { name: "Cancel" }).click();
  await expect(ask).toBeHidden();
  await bar.getByRole("button", { name: "Delete" }).click();
  await ask.getByRole("button", { name: "Delete", exact: true }).click();
  await toast("2 tracks deleted");
  await page.reload();
  await expect(page.getByText("Lagoon Drive")).toHaveCount(0);
  await expect(page.getByText("Coastline (Dub)")).toHaveCount(0);
});

/** The review panel shows what the decision needs; file and sender admin wait in one closed Details section. */
test("the review panel keeps the decision in view and folds the rest into Details", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Email").fill("demo@floortest.test");
  await page.getByRole("textbox", { name: "Password" }).fill("floortest-demo");
  await page.getByRole("button", { name: "Log in" }).click();
  await page.waitForURL(/\/dashboard\//);
  await page.setViewportSize(QUEUE_SIZE);
  await page.goto("/dashboard/review?view=queue&full=1"); // Needs review: the panel offers Keep (a kept track shows "Kept")

  const panel = page.getByRole("complementary", { name: "Review" });
  await expect(panel.getByRole("button", { name: /^Keep/ }).locator("visible=true").first()).toBeVisible();
  await expect(panel.getByText(/\d+ BPM ·/).locator("visible=true").first()).toBeVisible();

  // Details starts closed: Delete and Move aren't on screen until it's opened.
  const details = panel.locator("details[data-panel-details]");
  await expect(details.getByRole("button", { name: "Delete" })).toBeHidden();
  await details.locator("summary").click();
  await expect(details.getByRole("button", { name: "Delete" })).toBeVisible();
  // The sender sits in its own card beside Details (owner, 18 Nov), always open.
  await expect(panel.getByText("Full history →").locator("visible=true").first()).toBeVisible();
});

/** The owner adds their own file on Projects (1b); a callout page has no Add tracks; strangers are refused. */
test("the owner adds a WAV on Projects, not from a callout page; strangers and other collections are refused", async ({ page, browser }) => {
  // Signed out: refused.
  const anon = await browser.newContext();
  expect((await anon.request.post(`http://localhost:${process.env.E2E_PORT || 3210}/api/collections/2/upload`, { data: { fileName: "x.wav", size: 10, title: "X", rights: true } })).status()).toBe(401);
  await anon.close();

  await page.goto("/login");
  await page.getByLabel("Email").fill("demo@floortest.test");
  await page.getByRole("textbox", { name: "Password" }).fill("floortest-demo");
  await page.getByRole("button", { name: "Log in" }).click();
  await page.waitForURL(/\/dashboard\//);
  // A collection that isn't theirs (or doesn't exist): not found.
  expect((await page.request.post("/api/collections/999999/upload", { data: { fileName: "x.wav", size: 10, title: "X", rights: true } })).status()).toBe(404);

  // A callout page has no Add tracks (owner, 16 Nov: Projects only); your own files are added on Projects.
  await page.goto("/dashboard/collections/2");
  await expect(page.getByRole("button", { name: "Add tracks" })).toHaveCount(0);
  await page.goto("/dashboard/collections?tab=projects");
  // + Add → Import opens the file picker from a React handler, so a click before the page has hydrated does nothing (the
  // 17 Nov #596 run timed out that way under load). Try until the picker really opens, then hand it the file once.
  await expect(async () => {
    const chooser = page.waitForEvent("filechooser", { timeout: 3_000 });
    const add = page.getByRole("button", { name: "Add", exact: true });
    if ((await add.getAttribute("aria-expanded")) !== "true") await add.click();
    await page.getByRole("menuitem", { name: /^Import/ }).click();
    await (await chooser).setFiles({ name: "Owner Promo.wav", mimeType: "audio/wav", buffer: wav(4) });
  }).toPass({ timeout: 30_000 });
  await page.getByLabel(/own these recordings/).check();
  await page.getByRole("button", { name: "Add 1 track" }).click();
  await expect(page.getByText("Added", { exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("Owner Promo").locator("visible=true").first()).toBeVisible();
});

