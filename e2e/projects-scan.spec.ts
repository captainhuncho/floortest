import { expect, logIn, test, wav } from "./fixtures";

// The fake scanner's port follows playwright.config.ts (E2E_SCANNER_PORT, default 3211).
const SCANNER = `http://127.0.0.1:${process.env.E2E_SCANNER_PORT || 3211}`;

/**
 * A Projects upload goes through the virus check and lands, end to end. The fake scanner uses the real scanner's key
 * rule, so if Projects files are ever stored in a folder the scanner won't read, this upload is held instead of landing
 * and the test fails (6 Dec: every Projects upload was held in production for that reason, and no test noticed).
 */
test("a Projects upload is virus-checked and lands in Projects", async ({ page }) => {
  await page.request.post(`${SCANNER}/__mode`, { data: {} });
  await logIn(page, "demo@floortest.test");
  const file = wav(2);
  const start = await page.request.post("/api/music/upload", { data: { fileName: "Scan Check.wav", size: file.length, title: "Scan Check", artist: "E2E", genre: "House" } });
  expect(start.ok(), await start.text()).toBe(true);
  const { uploadId, target } = (await start.json()) as { uploadId: string; target: { url: string; headers: Record<string, string> } };
  expect((await page.request.put(target.url, { headers: target.headers, data: file })).ok()).toBe(true);
  const done = await page.request.post("/api/music/upload/complete", { data: { uploadId, duration: 2, bpm: 124 } });
  expect(done.status(), await done.text()).toBe(200);
  expect(((await done.json()) as { id?: number }).id).toBeGreaterThan(0);
  expect((await (await page.request.get(`${SCANNER}/__seen`)).json()) as string[]).toContain("POST /scan");
});
