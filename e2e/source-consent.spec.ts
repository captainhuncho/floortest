import { expect, test } from "./fixtures";

/**
 * Where a visitor came from waits for Accept (owner, 4 Dec 2026): before a choice, and after Not now, the home page and
 * the legal pages store nothing; Accept on the page stores the first touch from that page's tags.
 */
const KEY = "floortest-source";
const stored = (page: import("@playwright/test").Page) => page.evaluate((k) => sessionStorage.getItem(k), KEY);

test.beforeEach(async ({ page }) => {
  // The fixtures save "Not now" so the banner stays out of the way; these tests need the banner.
  await page.context().clearCookies({ name: "ft_consent" });
});

for (const path of ["/", "/privacy"]) {
  test(`${path}: nothing stored before Accept or after Not now, the first touch after Accept`, async ({ page }) => {
    await page.goto(`${path}?utm_source=e2e&utm_medium=test`);
    const banner = page.getByRole("button", { name: "Accept" });
    await expect(banner).toBeVisible();
    expect(await stored(page)).toBeNull();

    // The server saves the choice too (board #562): wait for that, so it can't land after the cookie is cleared below.
    const saved = page.waitForResponse((r) => r.url().endsWith("/api/consent") && r.request().method() === "POST");
    await page.getByRole("button", { name: "Not now" }).click();
    await saved;
    expect(await stored(page)).toBeNull();

    await page.context().clearCookies({ name: "ft_consent" });
    // A fresh start, as in a new tab: this tab would otherwise show its own last action (Not now) again.
    await page.evaluate(() => sessionStorage.removeItem("ft_consent_last"));
    await page.goto(`${path}?utm_source=e2e&utm_medium=test`);
    await page.getByRole("button", { name: "Accept" }).click();
    await expect.poll(() => stored(page)).toBe("e2e / test");
  });
}
