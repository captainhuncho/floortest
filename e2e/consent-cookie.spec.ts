import { expect, test } from "./fixtures";

/**
 * The cookie banner's choice lasts a year in every browser (board #562): the server sets it too, because Safari keeps
 * a cookie the page writes itself for 7 days at most. Cookie settings clears it on the server as well.
 */
test.beforeEach(async ({ page }) => {
  // The fixtures save "Not now" so the banner stays out of the way; this test needs the banner.
  await page.context().clearCookies({ name: "ft_consent" });
  await page.context().clearCookies({ name: "ft_consent_floor" });
});

test.afterEach(async ({ page }) => {
  // Leave the context as the fixtures set it up: no choice saved by this test outlives it.
  await page.context().clearCookies({ name: "ft_consent" });
  await page.context().clearCookies({ name: "ft_consent_floor" });
});

test("Accept is saved by the server for a year; Cookie settings clears it and the banner asks again", async ({ page }) => {
  await page.goto("/privacy");
  const saved = page.waitForResponse((r) => r.url().endsWith("/api/consent") && r.request().method() === "POST");
  await page.getByRole("button", { name: "Accept" }).click();
  const res = await saved;
  expect(res.status()).toBe(204);
  // Playwright leaves Set-Cookie out of headers(); allHeaders() has it.
  expect((await res.allHeaders())["set-cookie"]).toMatch(/ft_consent=accepted\.\d+; Max-Age=31536000; Path=\/; SameSite=Lax/);
  const cookie = (await page.context().cookies()).find((c) => c.name === "ft_consent");
  expect(cookie?.value).toMatch(/^accepted\.\d+$/);
  expect(cookie!.expires - Date.now() / 1000).toBeGreaterThan(360 * 86_400);

  await page.reload();
  await expect(page.getByRole("button", { name: "Accept" })).toHaveCount(0);

  const cleared = page.waitForResponse((r) => r.url().endsWith("/api/consent") && r.request().method() === "DELETE");
  await page.goto("/privacy#cookie-settings");
  expect((await cleared).status()).toBe(204);
  await expect(page.getByRole("button", { name: "Accept" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: "Accept" })).toBeVisible();
  expect((await page.context().cookies()).find((c) => c.name === "ft_consent")).toBeUndefined();
});

test("Accept, Cookie settings, then Not now before the Accept is answered: it ends rejected and nothing optional starts", async ({ page }) => {
  // Safety, 14 Dec: on a slow connection the Accept's answer can land after "Not now" has reloaded the page.
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  await page.route("**/api/consent", async (route) => {
    const body = route.request().postData();
    if (route.request().method() === "POST" && body?.includes('"accepted"')) await held;
    await route.continue();
  });
  await page.goto("/privacy?utm_source=e2e&utm_medium=test");
  await page.getByRole("button", { name: "Accept" }).click();
  await page.evaluate(() => (window.location.hash = "#cookie-settings"));
  await expect(page.getByRole("button", { name: "Not now" })).toBeVisible();
  const reloaded = page.waitForEvent("load");
  await page.getByRole("button", { name: "Not now" }).click();
  await reloaded;

  const lateAccept = page.waitForResponse((r) => r.url().endsWith("/api/consent") && (r.request().postData() ?? "").includes('"accepted"'));
  release();
  expect((await lateAccept).status()).toBe(204);
  await page.goto("/privacy?utm_source=e2e&utm_medium=test");
  await expect(page.getByRole("button", { name: "Accept" })).toHaveCount(0);
  // The late Accept set "accepted" with an older number; the page wrote "Not now" back over it.
  await expect.poll(async () => (await page.context().cookies()).find((c) => c.name === "ft_consent")?.value).toMatch(/^rejected\.\d+$/);
  await page.reload();
  await expect(page.getByRole("button", { name: "Accept" })).toHaveCount(0);
  expect((await page.context().cookies()).find((c) => c.name === "ft_consent")?.value).toMatch(/^rejected\.\d+$/);
});
