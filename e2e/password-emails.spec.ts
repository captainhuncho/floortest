import type { Page } from "@playwright/test";
import { expect, hydrated, logIn, test, TEST_PASSWORD } from "./fixtures";
import { LINKS } from "./link-pages-data";

/**
 * The website's two password emails, sent from one shared place (board #470, Phase B a): "Forgot your password?" emails
 * a working one-hour link, and changing the password on the Security page emails the notice. Seeded accounts, so this
 * spec adds no sign-ups to the run's per-connection sign-up limit.
 */

const MAIL = `http://127.0.0.1:${Number(process.env.E2E_MAIL_PORT || 3212)}/mail`;
const NEXT = "copper-meadow-signal-47";

const inbox = async (page: Page, email: string, since: number) =>
  ((await (await page.request.get(`${MAIL}?to=${encodeURIComponent(email)}`)).json()) as { subject?: string; body: string; at: number }[]).filter((m) => m.at >= since);

test("forgot your password: the reset email arrives and its link sets a new password", async ({ browser }) => {
  const email = LINKS.pwForgot.email;
  const other = await browser.newContext();
  const visitor = await other.newPage();
  const since = Date.now();
  await visitor.goto("/forgot");
  await hydrated(visitor.getByLabel("Email"));
  await visitor.getByLabel("Email").fill(email);
  await visitor.getByRole("button", { name: "Email me a reset link" }).click();
  await expect(visitor.getByText("Check your email.")).toBeVisible();
  let link = "";
  await expect
    .poll(async () => {
      link = (await inbox(visitor, email, since)).at(-1)?.body.match(/\/reset\/[A-Za-z0-9_-]+/)?.[0] ?? "";
      return link;
    }, { timeout: 30_000 })
    .toMatch(/^\/reset\//);
  await visitor.goto(link);
  await visitor.getByLabel("New password").fill(NEXT);
  await visitor.getByLabel("Confirm it").fill(NEXT);
  const save = visitor.getByRole("button", { name: "Save and log in" });
  await hydrated(save);
  await save.click();
  await visitor.waitForURL(/\/dashboard\//, { timeout: 60_000 });
  await other.close();
});

test("changing the password on the Security page emails the notice", async ({ page }) => {
  const email = LINKS.pwChange.email;
  await logIn(page, email);
  const since = Date.now();
  await page.goto("/dashboard/settings/security");
  await hydrated(page.getByLabel("Current password"));
  await page.getByLabel("Current password").fill(TEST_PASSWORD);
  await page.getByLabel("New password", { exact: true }).fill(NEXT);
  await page.getByLabel("Repeat new password").fill(NEXT);
  await page.getByRole("button", { name: "Change password" }).click();
  await expect(page.getByText("Password changed. Other devices were signed out.")).toBeVisible();
  await expect
    .poll(async () => (await inbox(page, email, since)).some((m) => /password was just changed/.test(m.body)), { timeout: 30_000 })
    .toBe(true);
});
