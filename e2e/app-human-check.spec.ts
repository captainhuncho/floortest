import { expect, test } from "./fixtures";

/** The app's human-check page (board #65): framed by nobody, not cached or indexed, no cookies, only our own scripts. */
test("the human-check page sends the safe headers, sets no cookie and loads only its own scripts", async ({ request }) => {
  const res = await request.get("/app/human-check?token=leak", { maxRedirects: 0 });
  expect(res.status()).toBe(200);
  const h = res.headers();
  expect(h["x-frame-options"]).toBe("DENY");
  expect(h["content-security-policy"] ?? "").toMatch(/frame-ancestors 'none'/);
  expect(h["cache-control"] ?? "").toMatch(/no-store/);
  expect(h["x-robots-tag"] ?? "").toMatch(/noindex/);
  expect(h["set-cookie"]).toBeUndefined();
  const html = await res.text();
  // Next.js copies the request URL into its own router data inside a script; the page must never render it itself.
  expect(html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, "")).not.toContain("leak");
  for (const [, src] of html.matchAll(/<script[^>]+src="([^"]+)"/g)) {
    expect(src.startsWith("/_next/") || src.startsWith("https://challenges.cloudflare.com/"), src).toBe(true);
  }
});

test("in a browser outside the app it says to open it from the app, with no cookie banner", async ({ page }) => {
  await page.goto("/app/human-check");
  // With the bot check off (tests) there is nothing to solve; either way no banner covers the sheet.
  await expect(page.getByText(/No check is needed right now|Open this from the FloorTest app/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Accept" })).toHaveCount(0);
});
