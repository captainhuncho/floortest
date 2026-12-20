import type { Page } from "@playwright/test";
import { expect, logIn, test } from "./fixtures";
import { LINKS } from "./link-pages-data";

/**
 * The Cookie Policy says "Cookie settings" is at the bottom of every page (board #634). Each public page is opened on a
 * phone-sized touch screen: the link is there once, easy to tap, not cut off, and it brings the banner back.
 */
test.use({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true });

const PAGES = [
  "/",
  "/cookies",
  "/privacy",
  "/terms",
  "/trust",
  "/security",
  "/privacy-choices",
  "/takedown",
  "/law-enforcement",
  "/content-rules",
  "/contact",
  "/pricing",
  "/receive-new-music",
  "/after-you-send-a-track",
  "/login",
  "/coming-soon",
  "/sent",
  `/sent/${LINKS.sentToken}`,
  "/sent/no-such-link",
  `/receipt/${LINKS.receiptToken}`,
  "/receipt/no-such-receipt",
  `/${LINKS.desk.handle}`,
  "/no-such-desk-here",
  "/c/no-such-link",
  `/join/${LINKS.inviteSecret}`,
  `/verify-email/${LINKS.verifyToken}`,
  `/confirm-email/${LINKS.confirmToken}`,
  "/newsletter/unsubscribe/no-such-link",
  "/waitlist/no-thanks",
  "/no/such/page",
];

async function reopensTheBanner(page: Page) {
  const link = page.getByRole("link", { name: "Cookie settings", exact: true });
  await expect(link).toHaveCount(1);
  await link.scrollIntoViewIfNeeded();
  const box = (await link.boundingBox())!;
  expect(Math.round(box.height)).toBeGreaterThanOrEqual(44);
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(375);
  const accept = page.getByRole("button", { name: "Accept", exact: true });
  await expect(accept).toHaveCount(0);
  // Pressed again if the page wasn't listening yet: before that, the link only adds its # to the address.
  await expect(async () => {
    await link.click();
    await expect(accept).toBeVisible({ timeout: 2_000 });
  }).toPass();
}

for (const path of PAGES)
  test(`Cookie settings is at the foot of ${path.replace(/e2eLinkPages\w+/, "(a private link)")}`, async ({ page }) => {
    await page.goto(path);
    expect(await page.evaluate(() => document.documentElement.scrollWidth), "the page is no wider than the phone").toBeLessThanOrEqual(375);
    await reopensTheBanner(page);
  });

test("signed in, Cookie settings is in Settings", async ({ page }) => {
  await logIn(page, "demo@floortest.test");
  await page.goto("/dashboard/settings");
  await reopensTheBanner(page);
});

for (const [name, path] of [["a legal page", "/privacy"], ["a private link page", `/receipt/${LINKS.receiptToken}`]])
  test(`on ${name}, Cookie settings loads nothing from another site, before a choice or after Not now`, async ({ page, baseURL }) => {
    const own = new URL(baseURL ?? "http://localhost:3000").host;
    const elsewhere: string[] = [];
    page.on("request", (r) => {
      const url = new URL(r.url());
      if (/^(https?|wss?):$/.test(url.protocol) && url.host !== own) elsewhere.push(url.host);
    });
    await page.goto(path);
    await reopensTheBanner(page);
    await page.waitForLoadState("networkidle");
    // The next page, still with no choice made: the banner is there and nothing else has loaded.
    await page.goto("/cookies");
    await expect(page.getByRole("button", { name: "Accept", exact: true })).toBeVisible();
    await page.waitForLoadState("networkidle");
    expect(elsewhere).toEqual([]);

    await page.goto(path);
    const saved = page.waitForResponse((r) => r.url().endsWith("/api/consent") && r.request().method() === "POST");
    await page.getByRole("button", { name: "Not now", exact: true }).click();
    await saved;
    await page.reload();
    await page.waitForLoadState("networkidle");
    await expect(page.getByRole("button", { name: "Accept", exact: true })).toHaveCount(0);
    expect(elsewhere).toEqual([]);
  });
