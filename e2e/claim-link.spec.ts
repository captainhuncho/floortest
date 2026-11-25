import { expect, test } from "@playwright/test";

/**
 * With sign-up open (the main run), "Claim your link" stays as it was: the wide header goes to the hero's claim box and
 * the log-in page to sign-up. Invite-only is e2e/invite-only.spec.ts (npm run e2e:invite-only).
 */
test("open sign-up: Claim your link goes to the hero and to sign-up", async ({ page }) => {
  await page.goto("/");
  const header = page.getByRole("banner");
  await expect(header.getByRole("link", { name: "Request an invite" })).toHaveCount(0);
  await expect(header.getByRole("link", { name: "Claim your link" })).toHaveAttribute("href", "#hero");

  await page.goto("/login");
  await expect(page.getByRole("link", { name: "Request an invite" })).toHaveCount(0);
  await page.getByRole("link", { name: "Claim your link" }).first().click();
  await page.waitForURL(/\/signup/);
});
