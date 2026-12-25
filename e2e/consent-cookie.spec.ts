import { expect, hydrated, test } from "./fixtures";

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

  const settings = page.getByRole("link", { name: "Cookie settings", exact: true });
  await hydrated(settings);
  const cleared = page.waitForResponse((r) => r.url().endsWith("/api/consent") && r.request().method() === "DELETE");
  await settings.click();
  expect((await cleared).status()).toBe(204);
  await expect(page.getByRole("button", { name: "Accept" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: "Accept" })).toBeVisible();
  expect((await page.context().cookies()).find((c) => c.name === "ft_consent")).toBeUndefined();
});

test("an Accept answered after Cookie settings and Not now: this tab stays rejected, and a new tab starts nothing", async ({ page }) => {
  // Safety, 14 Dec: on a slow connection the Accept's answer can land after "Not now" has reloaded the page, or after
  // the tab has closed. The late answer is planted here exactly as the server would send it.
  let acceptSeq = 0;
  page.on("request", (r) => {
    const body = r.url().endsWith("/api/consent") ? r.postData() ?? "" : "";
    if (body.includes('"accepted"')) acceptSeq = JSON.parse(body).seq;
  });
  const late = () =>
    page.context().addCookies([{ name: "ft_consent", value: `accepted.${acceptSeq}`, domain: new URL(page.url()).hostname, path: "/", sameSite: "Lax", expires: Date.now() / 1000 + 86_400 }]);
  const consent = async () => (await page.context().cookies()).find((c) => c.name === "ft_consent")?.value;

  await page.goto("/privacy");
  await page.getByRole("button", { name: "Accept" }).click();
  await expect.poll(() => acceptSeq).toBeGreaterThan(0);
  await page.evaluate(() => (window.location.hash = "#cookie-settings"));
  await expect(page.getByRole("button", { name: "Not now" })).toBeVisible();
  const reloaded = page.waitForEvent("load");
  await page.getByRole("button", { name: "Not now" }).click();
  await reloaded;

  // The late Accept lands; this tab remembers its own Not now and writes it back.
  await late();
  await page.reload();
  await hydrated(page.getByRole("link", { name: "Cookie settings", exact: true }));
  await expect(page.getByRole("button", { name: "Accept" })).toHaveCount(0);
  await expect.poll(consent).toMatch(/^rejected\.\d+$/);

  // It lands again once that tab has closed, and a new tab reads it. While the first tab was open it could write its Not
  // now back first, and the new tab then rightly showed no banner. Its last answer is in before it closes.
  await page.waitForLoadState("networkidle");
  const fresh = await page.context().newPage();
  await page.close();
  await late();
  await fresh.goto("/privacy");
  const seen = await fresh.evaluate(() => document.cookie);
  // The new tab really holds the late Accept: with that rule broken it would count, no banner would show, and this fails.
  expect(seen).toContain(`ft_consent=accepted.${acceptSeq}`);
  await expect(fresh.getByRole("button", { name: "Accept" }), `older than Not now: no choice, the banner asks again (${seen})`).toBeVisible();
  await fresh.close();
});
