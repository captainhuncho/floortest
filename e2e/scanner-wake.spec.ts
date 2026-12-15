import type { Page } from "@playwright/test";
import { expect, logIn, test, wav } from "./fixtures";
import { freshOpsCode, opsLogIn } from "./ops-login";
import { OPS_EMAIL } from "./ops-account";

/**
 * Hold and scan (owner, 26 Oct). The virus scanner sleeps when idle. A track sent while it sleeps is received and held,
 * never refused and never on the desk unscanned; the every-15-minutes job wakes the scanner once for the batch and
 * delivers it. The scanner here is e2e/fake-scanner.mjs, the app waits 6 s for a waking scanner (SCAN_DEADLINE_MS in
 * playwright.config.ts) instead of 150 s, and the test runs the job itself.
 */
// The fake scanner's port follows playwright.config.ts (E2E_SCANNER_PORT, default 3211).
const SCANNER = `http://127.0.0.1:${process.env.E2E_SCANNER_PORT || 3211}`;
const CRON = { Authorization: "Bearer e2e-cron-secret-not-used-anywhere-else" };

// Each repeat of this spec (--repeat-each) sends as its own seeded sender (scan1–scan6@, scripts/seed.ts) from its own
// connection address (a documentation IP; the local copy reads it from this header, Vercel never does). Its sends then
// never meet the five-a-day limit per sender or the hourly one per connection, and never use up the other upload
// specs' (1 Nov: sharing sender@ hit the daily limit, so "is received" never came).
const run = () => test.info().repeatEachIndex;
const sender = () => `scan${(run() % 6) + 1}@floortest.test`;
test.beforeEach(async ({ page }) => page.context().setExtraHTTPHeaders({ "x-vercel-forwarded-for": `203.0.113.${26 + (run() % 200)}` }));

async function scannerMode(page: Page, mode: { asleepMs?: number; down?: boolean }) {
  await page.request.post(`${SCANNER}/__mode`, { data: mode });
}
const seen = async (page: Page) => (await (await page.request.get(`${SCANNER}/__seen`)).json()) as string[];
const runBatch = async (page: Page) => (await (await page.request.get("/api/cron/scan-held", { headers: CRON })).json()) as Record<string, number>;

async function send(page: Page, title: string) {
  await page.goto("/dashboard/send?to=maxwell");
  await page.getByLabel("Choose WAV or MP3 files").setInputFiles({ name: `Scanner - ${title}.wav`, mimeType: "audio/wav", buffer: wav(4) });
  await expect(page.getByRole("button", { name: /^Send to / })).toBeEnabled({ timeout: 30_000 });
  await page.getByRole("textbox", { name: "Title", exact: true }).fill(title);
  await page.getByRole("textbox", { name: "Artist", exact: true }).fill("Scanner");
  await page.getByRole("group", { name: /^Genre/ }).getByRole("button").first().click();
  await page.getByRole("group", { name: /^Mix/ }).getByRole("button", { name: "Mixed, not mastered" }).click();
  await page.getByRole("group", { name: /^Release/ }).getByRole("button", { name: "Unreleased" }).click();
  await page.getByRole("group", { name: /^AI use/ }).getByRole("button", { name: "None", exact: true }).click();
  await page.getByRole("button", { name: /^Send to / }).click();
}

test.afterEach(async ({ page }) => scannerMode(page, {}));

test("a sleeping scanner: the track is received and held without waking it, then the batch wakes it once and delivers", async ({ page }) => {
  await logIn(page, sender());
  await scannerMode(page, { asleepMs: 600_000 });
  await send(page, "Night Bus");
  await expect(page.getByRole("heading", { name: /“Night Bus” is received\./ })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(/We're checking it for viruses, which can take up to 20 minutes/)).toBeVisible();
  await expect(page.getByRole("link", { name: "Open your receipt" })).toHaveCount(0);
  expect(await seen(page)).not.toContain("POST /wake");
  expect(await seen(page)).not.toContain("POST /scan");

  const result = await runBatch(page);
  expect(result).toMatchObject({ delivered: 1, refused: 0, waiting: 0 });
  expect((await seen(page)).filter((s) => s === "POST /wake")).toHaveLength(1);
});

test("Ops sees why a track is held, retries it and confirms that it arrived at the receiving desk", async ({ page, browser, baseURL, request }) => {
  await logIn(page, sender());
  await scannerMode(page, { down: true });
  await send(page, "Held Over");
  await expect(page.getByRole("heading", { name: /“Held Over” is received\./ })).toBeVisible({ timeout: 30_000 });
  const ops = await browser.newPage({ baseURL });
  await ops.context().addCookies([{ name: "ft_consent", value: "rejected", url: baseURL! }]);
  try {
    await opsLogIn(ops);
    await ops.goto("/admin/jobs");
    await expect(ops.getByText("Waiting for a scanner verdict · 1")).toBeVisible();
    await scannerMode(page, {});
    await ops.getByRole("button", { name: "Retry held uploads" }).click();
    await expect(ops.getByText("No uploads waiting for the virus check.")).toBeVisible();
    await expect(ops.getByText(/Last scan batch · 1 saved/)).toBeVisible();
    await ops.getByText("Saved records", { exact: true }).first().click();
    // Recent runs are newest first; earlier tests in this file can leave their own saved records further down.
    await expect(ops.getByText(/Track delivered · record #\d+ · desk #\d+/).first()).toBeVisible();
  } finally {
    await ops.close();
  }
  // The receiver's queue, through the app API: earlier tests (3 wrong passwords in guards) leave this connection needing
  // the human check, which the test copy's Cloudflare test keys pass with this token (as in the isolation spec).
  const r = await request.post("/api/v1/auth/login", { data: { email: "demo@floortest.test", password: "floortest-demo", humanToken: "XXXX.DUMMY.TOKEN.XXXX" } });
  expect(r.status()).toBe(200);
  const queue = await request.get("/api/v1/queue", { headers: { Authorization: `Bearer ${(await r.json()).accessToken}` } });
  expect(((await queue.json()).tracks as { title: string }[]).some((t) => t.title === "Held Over")).toBe(true);
});

test("a super admin can hold and scan one test track on their own desk while the scanner stays healthy", async ({ page, request }) => {
  await opsLogIn(page);
  await page.goto("/admin/jobs");
  await scannerMode(page, {});
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Hold a test upload" }).click();
  await expect(page.getByText("Test upload waiting for an Ops retry · 1")).toBeVisible();
  expect(await runBatch(page)).toMatchObject({ delivered: 0 });
  expect(await seen(page)).not.toContain("POST /scan");

  const login = await request.post("/api/v1/auth/login", {
    data: { email: OPS_EMAIL, password: "floortest-demo", code: await freshOpsCode(), humanToken: "XXXX.DUMMY.TOKEN.XXXX" },
  });
  expect(login.status()).toBe(200);
  const headers = { Authorization: `Bearer ${(await login.json()).accessToken}` };
  const title = "FloorTest scanner recovery check";
  const queue = async () => {
    const response = await request.get("/api/v1/queue", { headers });
    expect(response.status()).toBe(200);
    return (await response.json()).tracks as { id: number; title: string }[];
  };
  const before = new Set((await queue()).filter((track) => track.title === title).map((track) => track.id));

  await page.getByRole("button", { name: "Retry held uploads" }).click();
  await expect(page.getByText("No uploads waiting for the virus check.")).toBeVisible();
  await expect(page.getByText(/Last scan batch · 1 saved/)).toBeVisible();
  await page.getByText("Saved records", { exact: true }).first().click();
  const record = page.getByText(/Track delivered · record #\d+ · desk #\d+/).first();
  await expect(record).toBeVisible();
  const deliveredId = Number((await record.innerText()).match(/record #(\d+)/)?.[1]);
  expect((await seen(page)).filter((request) => request === "POST /scan")).toHaveLength(1);
  expect(before.has(deliveredId)).toBe(false);
  expect((await queue()).find((track) => track.id === deliveredId)?.title).toBe(title);
});
