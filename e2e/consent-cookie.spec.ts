import { expect, test } from "./fixtures";

/**
 * The cookie banner's choice lasts a year in every browser (board #562): the server sets it too, because Safari keeps
 * a cookie the page writes itself for 7 days at most. Cookie settings clears it on the server as well.
 */
test.beforeEach(async ({ page }) => {
  // The fixtures save "Not now" so the banner stays out of the way; this test needs the banner.
  await page.context().clearCookies({ name: "ft_consent" });
});

test.afterEach(async ({ page }) => {
  // Leave the context as the fixtures set it up: no choice saved by this test outlives it.
  await page.context().clearCookies({ name: "ft_consent" });
});

test("Accept is saved by the server for a year; Cookie settings clears it and the banner asks again", async ({ page }) => {
  await page.goto("/privacy");
  const saved = page.waitForResponse((r) => r.url().endsWith("/api/consent") && r.request().method() === "POST");
  await page.getByRole("button", { name: "Accept" }).click();
  const res = await saved;
  expect(res.status()).toBe(204);
  // Playwright leaves Set-Cookie out of headers(); allHeaders() has it.
  expect((await res.allHeaders())["set-cookie"]).toContain("ft_consent=accepted; Max-Age=31536000; Path=/; SameSite=Lax");
  const cookie = (await page.context().cookies()).find((c) => c.name === "ft_consent");
  expect(cookie?.value).toBe("accepted");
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
