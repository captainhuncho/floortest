import { expect, test } from "./fixtures";

/**
 * Sign-up invite-only, as the live beta is (run: npm run e2e:invite-only). Every "Claim your link" a new visitor meets
 * must lead somewhere they can act: the waitlist, labelled "Request an invite", starting them on its first field. Before
 * this (25 Nov) the wide header jumped to the hero already on screen, the phone claim bar went back to the hero's field,
 * and the log-in page sent people to a sign-up that stops at "Invite-only for now". Someone holding an invite still
 * reaches sign-up.
 */

test("wide header: Request an invite takes you to the waitlist's first field", async ({ page }) => {
  await page.goto("/");
  const header = page.getByRole("banner");
  await expect(header.getByRole("link", { name: "Claim your link" })).toHaveCount(0);
  await header.getByRole("link", { name: "Request an invite" }).click();
  const name = page.locator('#waitlist input[name="name"]');
  await expect(name).toBeFocused();
  await expect(name).toBeInViewport();
});

test("phone claim bar: Request an invite takes the typed link to the waitlist", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.locator("#claim-name").fill("kwame-beats");
  // Past the hero's claim box, well before the waitlist: the bar slides up.
  await page.evaluate(() => {
    const hero = document.querySelector('[data-claim="hero"]')!.getBoundingClientRect();
    window.scrollTo(0, window.scrollY + hero.bottom + 200);
  });
  // The claim bar's button (the waitlist form's own submit has the same words).
  const bar = page.locator(".h1e-bar").getByRole("button", { name: "Request an invite" });
  // The hero and end claim boxes keep "Claim your link": in invite mode their button already goes to the waitlist.
  await expect(bar).toBeVisible();
  await bar.click();
  const name = page.locator('#waitlist input[name="name"]');
  await expect(name).toBeFocused();
  await expect(name).toBeInViewport();
  await expect(page.locator('#waitlist input[name="handle"]')).toHaveValue("kwame-beats");
});

test("log in: new visitors go to the waitlist, an invite still reaches sign-up", async ({ page }) => {
  await page.goto("/login");
  await expect(page.getByRole("link", { name: "Claim your link" })).toHaveCount(0);
  await page.getByRole("link", { name: "Request an invite" }).click();
  await page.waitForURL(/\/#waitlist$/);
  await expect(page.locator("#waitlist form")).toBeInViewport();

  // The form's own footer shows on phones (the desktop frame shows the top row instead).
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/login");
  await expect(page.getByText("Have an invite?")).toBeVisible();
  await page.getByRole("link", { name: "Sign up", exact: true }).click();
  await page.waitForURL(/\/signup/);
});
