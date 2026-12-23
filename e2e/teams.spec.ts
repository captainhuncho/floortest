import fs from "node:fs";
import path from "node:path";
import type { Browser, Page, Route } from "@playwright/test";
import { currentStep, totpCode } from "../src/lib/totp";
import { DESKTOP_SIZE, expect, hydrated, logIn, preparePage, QUEUE_SIZE, submitLogin, test, TEST_PASSWORD, wav } from "./fixtures";
import { opsLogIn } from "./ops-login";

/**
 * Account teams, end to end (switched on only in the test copy: SEED_TEAMS). Its own owner, Tia (teams@), has 3 seats
 * (Free 1 + 2 add-ons), a callout with tracks waiting, and Lena on her team as a member; the spec turns two-step sign-in
 * on for Tia, so it never changes the demo account other specs use (1 Nov). Members switch desks, work the team's desk, can't open the
 * owner's settings, comment for the team (Review Together), and their replies wait for approval when the owner turns that on.
 */
test.describe.configure({ mode: "serial" });

// The owner turns on two-step sign-in in the first test (owners manage their team only with it on), so later tests
// sign the owner in with a code. Two-step refuses a step it has already seen, so a code waits for a fresh step.
// The secret is kept in the throwaway test copy's folder too (fresh each run), so a rerun of the first test in the same
// run (--repeat-each, or after a failure restarts the worker) signs in with the code instead of waiting for the desk.
const SECRET_FILE = path.join(".e2e", "teams-totp-secret");
let totpSecret = "";
let lastStep = 0;
async function freshCode() {
  while (currentStep() <= lastStep) await new Promise((r) => setTimeout(r, 1000));
  lastStep = currentStep();
  return totpCode(totpSecret, lastStep);
}
async function logInWithTwoStep(page: Page) {
  await page.goto("/login");
  // submitLogin also answers the human check that earlier specs may have triggered for this account.
  await submitLogin(page, "teams@floortest.test", /\/login\/verify/);
  await enterCode(page);
}
async function enterCode(page: Page) {
  await page.getByLabel("Code").fill(await freshCode());
  await page.getByRole("button", { name: "Verify" }).click();
  await page.waitForURL(/\/dashboard\//);
}

const TEAM_BAR = /On Tia Teams.s desk as a member/;
/** The "Switch desk" window in Settings: says which desk is open now, then opens the other one. */
async function switchDesk(page: Page, from: string, to: string) {
  await page.goto("/dashboard/settings");
  const row = page.getByRole("button", { name: /^Switch desk/ });
  await hydrated(row);
  await row.click();
  const desks = page.getByRole("dialog", { name: "Switch desk" });
  await expect(desks.locator('button[aria-current="true"]')).toContainText(from);
  await desks.getByRole("button", { name: to }).click();
  await page.waitForURL(/\/dashboard\/floor/);
}
/** The number beside Queue in the menu, as a screen reader hears it. Not there when nothing waits. */
const queueNumber = (page: Page) => page.getByRole("navigation", { name: "Main" }).filter({ visible: true }).getByRole("link", { name: /^Queue/ }).locator("span").filter({ hasText: /need review$/ }).first();
/** How many the open desk's own Queue page says are waiting. */
const waitingOnPage = async (page: Page) => (await page.getByRole("navigation", { name: "Status" }).getByRole("link", { name: /^Needs review/ }).innerText()).match(/\d+/)![0];
/** A second person's own browser, set up like the test's page. */
async function secondBrowser(browser: Browser, baseURL: string | undefined) {
  const page = await (await browser.newContext({ baseURL })).newPage();
  await preparePage(page, baseURL);
  await page.goto("/api/health");
  await page.bringToFront();
  return page;
}

test("the owner sees the team, turns on reply approval and invites someone", async ({ page }) => {
  // A rerun in the same run finds two-step already on from the first go: sign in with the code it saved.
  await page.goto("/login");
  await submitLogin(page, "teams@floortest.test", /\/dashboard\/|\/login\/verify/);
  const rerun = /\/login\/verify/.test(page.url());
  if (rerun) {
    totpSecret ||= fs.readFileSync(SECRET_FILE, "utf8");
    // A restarted worker forgets the last step used: wait for a new one, since the first go's last code is spent.
    lastStep = Math.max(lastStep, currentStep());
    await enterCode(page);
  }
  await page.goto("/dashboard/settings/team");
  if (rerun) {
    // The first go's invite holds the last seat and makes the People list long enough to fold (settings folds, 31 Oct):
    // open the fold once React owns its button (a click before that does nothing), cancel the invite, and reload so
    // the run starts as seeded, with two people and the list open again.
    const people = page.getByRole("button", { name: /^People ·/ });
    if ((await people.getAttribute("aria-expanded")) === "false") {
      await hydrated(people);
      await people.click();
      await expect(people).toHaveAttribute("aria-expanded", "true");
    }
    const leftover = page.getByRole("button", { name: "Cancel invite" });
    if (await leftover.count()) {
      await hydrated(leftover.first());
      await leftover.first().click();
      await expect(leftover).toHaveCount(0);
    }
    await page.reload();
  }
  await expect(page.getByRole("heading", { name: "People (2 of 3 seats)" })).toBeVisible();
  await expect(page.getByRole("region", { name: "People (2 of 3 seats)" }).getByText("Lena Listener", { exact: true })).toBeVisible();
  if (!rerun) {
    // Owners manage their team only with two-step sign-in on (owner, 15 Oct): the invite form waits until then.
    await expect(page.getByText("Two-step sign-in keeps the whole team safe.")).toBeVisible();
    await expect(page.getByLabel("Email to invite")).toHaveCount(0);
    await page.goto("/dashboard/settings/security");
    // Under load "Set up" showed before React owned it and the click did nothing (1 Nov): wait for React first.
    const setUp = page.getByRole("button", { name: "Set up" });
    await hydrated(setUp);
    await setUp.click();
    totpSecret = (await page.locator("p.font-mono").first().innerText()).replace(/\s/g, "");
    fs.writeFileSync(SECRET_FILE, totpSecret);
    await page.getByLabel("6-digit code").fill(await freshCode());
    await page.getByLabel("Password", { exact: true }).fill(TEST_PASSWORD);
    await page.getByRole("button", { name: "Turn on" }).click();
    await expect(page.getByText("Save your recovery codes")).toBeVisible();
    await page.goto("/dashboard/settings/team");
  }
  await expect(page.getByText("Two-step sign-in keeps the whole team safe.")).toHaveCount(0);
  await page.getByRole("checkbox", { name: /need approval before they.re sent/ }).check();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Saved.")).toBeVisible();
  await page.getByLabel("Email to invite").fill("newperson@example.test");
  await page.getByRole("button", { name: "Invite" }).click();
  await expect(page.getByText("Invite sent to newperson@example.test.")).toBeVisible();
  await expect(page.getByText(/newperson@example.test · invited as member/)).toBeVisible();
  // Every width: the email field keeps room to type, and no name, picker or button is cut off by the list's edge.
  for (const width of [320, 375, 768, 828, 1024, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await expect.poll(async () => (await page.getByLabel("Email to invite").boundingBox())!.width, { message: `email field at ${width}` }).toBeGreaterThan(200);
    const list = page.getByRole("region", { name: /^People \(/ }).getByRole("list");
    const edge = await list.evaluate((el) => el.getBoundingClientRect().right);
    for (const control of [list.getByLabel("Role for Lena Listener"), list.getByText("Runs callouts"), list.getByRole("button", { name: "Remove" }), list.getByRole("button", { name: "Cancel invite" })]) {
      const box = (await control.boundingBox())!;
      expect(box.x + box.width, `${control} at ${width}`).toBeLessThanOrEqual(edge);
    }
    const name = await list.getByText("Lena Listener", { exact: true }).evaluate((el) => [el.scrollWidth, el.clientWidth]);
    expect(name[0], `the name at ${width}`).toBeLessThanOrEqual(name[1]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `no sideways scroll at ${width}`).toBe(true);
  }
});

test("a member switches to the team's desk, can't open owner settings, and their reply waits for approval", async ({ page }) => {
  await logIn(page, "listener@floortest.test");
  await page.goto("/dashboard/settings");
  await page.getByRole("button", { name: /^Switch desk/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: /Tia Teams/ }).click();
  await expect(page.getByText(/On Tia Teams.s desk as a member/)).toBeVisible();
  // The Floor's rows for a member: no Analytics, which is for the owner and A&R / Admins, and no switch for the link.
  await page.goto("/dashboard/floor");
  const more = page.getByRole("navigation", { name: "More" });
  await expect(more.getByRole("link")).toHaveText([/^Contacts/, /^Activity/, /^How it works/]);
  await expect(page.getByRole("switch", { name: "Open for tracks" })).toHaveCount(0);
  // Members can't send as the account, so Send isn't offered; nor are the owner's setup checklist or link controls.
  await expect(page.getByRole("link", { name: /^Send$/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Hide this" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Getting started" })).toHaveCount(0);
  await page.setViewportSize(QUEUE_SIZE);
  await page.goto("/dashboard/review?view=queue&full=1");
  // Members can't delete tracks. (Deleting their own Review Together comment, left by an earlier go, is theirs to do.)
  const trackDelete = page.getByRole("button", { name: "Delete", exact: true }).and(page.locator(':not([aria-label="Review together"] *)'));
  await expect(trackDelete).toHaveCount(0);
  await page.setViewportSize(DESKTOP_SIZE);

  // Callouts are for members the owner or an A&R / Admin has ticked: an unticked member gets no + Add on Collections.
  await page.goto("/dashboard/collections");
  await expect(page.getByRole("heading", { name: "Collections", level: 1 })).toBeVisible();
  await expect(page.getByRole("button", { name: "Add", exact: true })).toHaveCount(0);
  // Nor on Projects: importing, projects and folders are the owner's and A&R / Admins'.
  await page.goto("/dashboard/projects");
  await expect(page).toHaveURL(/\/dashboard\/collections\?tab=projects/);
  await expect(page.getByRole("heading", { name: "Collections", level: 1 })).toBeVisible();
  await expect(page.getByRole("button", { name: "Add", exact: true })).toHaveCount(0);

  // Owner-only and admin-only pages send members to the Team page instead.
  await page.goto("/dashboard/settings/security");
  await expect(page).toHaveURL(/\/dashboard\/settings\/team\?denied=1/);
  await expect(page.getByRole("link", { name: "Security" })).toHaveCount(0);
  // Analytics is for the owner and A&R / Admins (owner, 16 Nov): no menu entry, and the address goes to the Team page.
  await expect(page.getByRole("link", { name: "Analytics" })).toHaveCount(0);
  await page.goto("/dashboard/analytics");
  await expect(page).toHaveURL(/\/dashboard\/settings\/team\?denied=1/);
  // Calling the link's cover route directly is refused too (the page that offers it is A&R / Admin only).
  expect((await page.request.delete("/api/cover")).status()).toBe(403);

  // Review Together is part of the team desk: comment on a track for the team.
  await page.setViewportSize(QUEUE_SIZE);
  await page.goto("/dashboard/review?view=queue&full=1");
  // Review together sits in the folded Details under the compact card (owner, 19 Nov).
  await page.locator("details[data-panel-details]").first().evaluate((d) => ((d as HTMLDetailsElement).open = true));
  const together = page.getByRole("region", { name: "Review together" }).first();
  await together.getByRole("textbox", { name: "Comment for the team" }).fill("Strong groove, check the mixdown");
  await together.getByRole("button", { name: "Comment" }).click();
  await expect(together.getByText("Strong groove, check the mixdown").first()).toBeVisible();
  await page.setViewportSize(DESKTOP_SIZE);
  // The Queue's window shows a member the same comment, with Delete because it is their own.
  await page.goto("/dashboard/review?view=list");
  const rowMenu = page.locator("[data-row]").first().getByRole("button", { name: /^More for / });
  await hydrated(rowMenu);
  await rowMenu.click();
  await page.getByRole("menuitem", { name: "Comment for the team" }).click();
  const shared = page.getByRole("dialog", { name: "Comment for the team" }).getByRole("listitem").filter({ hasText: "Strong groove, check the mixdown" }).first();
  await expect(shared).toContainText("Lena Listener");
  await expect(shared.getByRole("button", { name: /^Delete/ })).toBeVisible();
  await page.keyboard.press("Escape");

  // The team's contacts are here; a reply from a member is held. Each go sends its own words: the same reply to the same
  // person within 10 minutes is refused as already sent.
  const reply = `Big tune. Can you send the extended mix? (${Date.now().toString(36)})`;
  await page.goto("/dashboard/contacts");
  await page.getByRole("link", { name: /Femi/ }).first().click();
  await page.getByRole("textbox", { name: /Message to/ }).fill(reply);
  await page.getByRole("button", { name: "Send email" }).click();
  await expect(page.getByRole("status").filter({ hasText: /Waiting for approval/ })).toBeVisible();
  await page.goto("/dashboard/settings/team");
  await expect(page.getByRole("heading", { name: "Your replies waiting for approval" })).toBeVisible();
  await expect(page.getByText(reply)).toBeVisible();
  // Who is on the team shows by name; other people's emails and the waiting invite aren't in the page at all.
  await expect(page.getByText("Tia Teams", { exact: true }).first()).toBeVisible();
  const html = await (await page.request.get("/dashboard/settings/team")).text();
  expect(html).toContain("listener@floortest.test");
  expect(html).not.toContain("teams@floortest.test");
  expect(html).not.toContain("newperson@example.test");

  // The desk's log shows what was done on it, but never the owner's own sign-ins or security settings.
  await page.goto("/dashboard/activity");
  await expect(page.getByText("The account holder's sign-ins and settings aren't shown.")).toBeVisible();
  await expect(page.getByText("Signed in", { exact: true })).toHaveCount(0);
});

test("the owner approves the held reply from the Team page", async ({ page }) => {
  await logInWithTwoStep(page);
  // A row on the Floor says a reply waits for the owner, and opens Team until Replies waiting has its own page.
  await page.goto("/dashboard/floor");
  await page.getByRole("region", { name: "This week" }).getByRole("link", { name: /^1\s*reply waiting for your approval/ }).click();
  await page.waitForURL(/\/dashboard\/settings\/team/);
  await expect(page.getByRole("heading", { name: "Waiting for approval (1)" })).toBeVisible();
  await expect(page.getByText(/Lena Listener → /).first()).toBeVisible();
  // An approval that fails: the page says so in its own words, with nothing of the error, and the reply still waits.
  let failed = 0;
  await page.route("**/dashboard/settings/team*", (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    failed++;
    return route.fulfill({ status: 500, contentType: "text/plain", body: "RAWERROR held_replies\n    at decideReply (src/lib/review.ts:1:1)\ndigest 1234567890" });
  });
  const approve = page.getByRole("button", { name: "Approve and send" });
  await hydrated(approve);
  await approve.click();
  await expect(page.getByRole("alert").filter({ hasText: "This page didn't load" })).toBeVisible();
  expect(failed).toBe(1);
  // innerText reads the page alone, not the dev server's own error window.
  expect(await page.locator("body").innerText()).not.toMatch(/RAWERROR|held_replies|review\.ts|digest|1234567890/i);
  await page.unroute("**/dashboard/settings/team*");
  await page.goto("/dashboard/settings/team");
  await expect(page.getByRole("heading", { name: "Waiting for approval (1)" })).toBeVisible();
  await page.getByRole("button", { name: "Approve and send" }).click();
  await expect(page.getByRole("heading", { name: "Waiting for approval (0)" })).toBeVisible();
  // The member's comment is on the owner's desk, signed by them.
  await page.setViewportSize(QUEUE_SIZE);
  await page.goto("/dashboard/review?view=queue&full=1");
  // Review together sits in the folded Details under the compact card (owner, 19 Nov).
  await page.locator("details[data-panel-details]").first().evaluate((d) => ((d as HTMLDetailsElement).open = true));
  await expect(page.getByRole("region", { name: "Review together" }).first().getByText("Lena Listener").first()).toBeVisible();
  await page.setViewportSize(DESKTOP_SIZE);
  // The same comment opens in the Queue's own window, where the owner adds one and takes it away again. Needs review
  // starts with the oldest track on both pages.
  await page.goto("/dashboard/review?view=list");
  const more = page.locator("[data-row]").first().getByRole("button", { name: /^More for / });
  await hydrated(more);
  await more.click();
  await page.getByRole("menuitem", { name: "Comment for the team" }).click();
  const comments = page.getByRole("dialog", { name: "Comment for the team" });
  await expect(comments.getByText("Strong groove, check the mixdown").first()).toBeVisible();
  const mine = `Agreed (${Date.now().toString(36)})`;
  const box = comments.getByRole("textbox", { name: "Comment for the team" });
  await box.fill(mine);
  // A comment that never arrives keeps its words.
  const dropped = (r: Route) => (r.request().method() === "POST" ? r.abort() : r.fallback());
  await page.route("**/dashboard/review**", dropped);
  await comments.getByRole("button", { name: "Comment", exact: true }).click();
  // The message is inside the open window: behind it, it would be dimmed and out of a screen reader's reach.
  await expect(comments.locator("[data-toast]").filter({ hasText: "That didn't go through, so nothing changed." })).toBeVisible();
  await expect(box).toHaveValue(mine);
  await page.unroute("**/dashboard/review**", dropped);
  await comments.getByRole("button", { name: "Comment", exact: true }).click();
  await expect(comments.getByRole("listitem").filter({ hasText: mine })).toBeVisible();
  await expect(box).toHaveValue("");
  await comments.getByRole("listitem").filter({ hasText: mine }).getByRole("button", { name: /^Delete/ }).click();
  await expect(comments.getByText(mine)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(more).toBeFocused();
  // The account log names who did each thing: the held reply was the member's.
  await page.goto("/dashboard/activity");
  await expect(page.getByText("by Lena Listener").first()).toBeVisible();
});

test("full review: a member's answer the server refuses says so, and its track comes back", async ({ page, browser, baseURL }) => {
  await logIn(page, "listener@floortest.test");
  await switchDesk(page, "Lena Listener", "Tia Teams");
  // The member's page stays as it was loaded: no refresh tells it about the owner's answer.
  await page.route("**/api/pulse/**", (r) => r.abort());
  await page.setViewportSize(QUEUE_SIZE);
  await page.goto("/dashboard/review?view=queue&full=1");
  const title = page.locator("[data-hero-card]").getByRole("heading", { level: 2 });
  const pass = page.getByRole("group", { name: "Decision" }).getByRole("button", { name: /^Not for me/ });
  await hydrated(pass);
  const track = await title.innerText();

  const tia = await secondBrowser(browser, baseURL);
  const menu = async (list: string, item: string | RegExp) => {
    await tia.goto(`/dashboard/review?view=list${list}`);
    const more = tia.locator("[data-row]").filter({ hasText: track }).getByRole("button", { name: /^More for / });
    await hydrated(more);
    await more.click();
    await tia.getByRole("menuitem", { name: item }).click();
  };
  try {
    await logInWithTwoStep(tia);
    await tia.setViewportSize(DESKTOP_SIZE);
    await menu("", /^Keep/);
    await expect(tia.locator("[data-toast]").filter({ hasText: `${track}: Kept` })).toBeVisible();

    await page.bringToFront();
    await pass.click();
    await expect(page.locator("[data-toast]").filter({ hasText: `Couldn't save that for “${track}”. Nothing changed. Try again.` })).toBeVisible();
    await expect(title).toHaveText(track);
    await expect(page.locator("[data-toast]").filter({ hasText: "Not for me:" })).toHaveCount(0);

    // Back as it was for the other tests.
    await menu("&s=kept", "Back to Needs review");
    await expect(tia.locator("[data-toast]").filter({ hasText: "is back in Needs review" })).toBeVisible();
  } finally {
    await tia.context().close();
  }
});

test("a member the owner ticks for callouts can make one; folders stay the owner's", async ({ page, browser, baseURL }) => {
  await logInWithTwoStep(page);
  await page.goto("/dashboard/settings/team");
  // The people list is folded; open it to reach each member's row.
  await page.getByRole("button", { name: /^People · / }).click();
  const tick = page.getByRole("checkbox", { name: "Let Lena Listener run callouts" });
  // A rerun may find the tick left on by an earlier go; turn it on either way and let the save land.
  if (!(await tick.isChecked())) {
    const saved = page.waitForResponse((r) => r.request().method() === "POST");
    await tick.check();
    await saved;
  }

  const member = await browser.newContext();
  const lena = await member.newPage();
  try {
    // The second browser needs the same set-up as the test's own page: the banner choice and the fake bot check, which a
    // full run asks for after earlier specs' sign-ins (without it, the sign-in waits for Cloudflare and never lands).
    await preparePage(lena, baseURL ?? undefined);
    await lena.goto("/api/health");
    await lena.bringToFront();
    await logIn(lena, "listener@floortest.test");
    await lena.goto("/dashboard/settings");
    await lena.getByRole("button", { name: /^Switch desk/ }).click();
    await lena.getByRole("dialog").getByRole("button", { name: /Tia Teams/ }).click();
    await expect(lena.getByText(/On Tia Teams.s desk as a member/)).toBeVisible();
    await lena.goto("/dashboard/collections");
    // + Add offers a ticked member a callout and nothing else: no folder.
    await lena.getByRole("button", { name: "Add", exact: true }).click();
    const sheet = lena.getByRole("menu", { name: "Add to Callouts" });
    await expect(sheet.getByRole("menuitem", { name: /^Callout/ })).toBeVisible();
    await expect(sheet.getByRole("menuitem")).toHaveCount(1);
    await lena.keyboard.press("Escape");
    await expect(sheet).toHaveCount(0);
    // A callout's own menu offers Edit to a ticked member, but never Move to folder or Delete; folder tiles have no menu.
    await lena.getByRole("button", { name: /^More for / }).first().click();
    await expect(lena.getByRole("menuitem", { name: /^Edit/ })).toBeVisible();
    await expect(lena.getByRole("menuitem", { name: /Move to folder|Delete|Rename/ })).toHaveCount(0);
    await lena.keyboard.press("Escape");
    // Projects stay the owner's and A&R / Admins': the tick adds nothing there.
    await lena.goto("/dashboard/collections?tab=projects");
    await expect(lena.getByRole("heading", { name: "Collections", level: 1 })).toBeVisible();
    await expect(lena.getByRole("button", { name: "Add", exact: true })).toHaveCount(0);
  } finally {
    await member.close();
  }

  // Untick again, so the member test above finds Lena unticked on the next run.
  await page.reload();
  await page.getByRole("button", { name: /^People · / }).click();
  const untick = page.getByRole("checkbox", { name: "Let Lena Listener run callouts" });
  const saved = page.waitForResponse((r) => r.request().method() === "POST");
  await untick.uncheck();
  await saved;
});

test("the log's line about the team reads on its own at phone widths, with nobody named beside it", async ({ page }) => {
  await logIn(page, "listener@floortest.test");
  await switchDesk(page, "Lena Listener", "Tia Teams");
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/dashboard/activity");
    // Left by the test above. Only what happened and the time: no name, no "by", no dot left hanging.
    const line = page.getByRole("listitem").filter({ hasText: "Let a member run callouts" }).first();
    await expect(line).toBeVisible();
    expect((await line.innerText()).replace(/\s+/g, " ").trim(), `at ${width}`).toMatch(/^Let a member run callouts \d{2}:\d{2}$/);
    const box = (await line.boundingBox())!;
    expect(box.x, `left edge at ${width}`).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width, `right edge at ${width}`).toBeLessThanOrEqual(width);
    expect(await line.evaluate((el) => [el, ...el.querySelectorAll("p")].every((p) => p.scrollWidth <= p.clientWidth)), `nothing cut off at ${width}`).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `no sideways scroll at ${width}`).toBe(true);
  }
});

test("switching desks: the menu, the desk's name and Send belong to the open desk, and so does Back", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize(DESKTOP_SIZE);
  const send = page.getByRole("navigation", { name: "Main" }).filter({ visible: true }).getByRole("link", { name: "Send", exact: true });
  const teamCallout = page.getByRole("navigation", { name: "Callouts" }).getByRole("link", { name: /^Team callout/ });
  const onTeam = async () => {
    await expect(page.getByText(TEAM_BAR)).toBeVisible();
    await expect(teamCallout).toBeVisible();
    await expect(send).toHaveCount(0);
    await expect(queueNumber(page)).toHaveText(/^[1-9]\d* need review$/);
  };
  const onOwn = async () => {
    await expect(send).toBeVisible();
    await expect(page.getByText(TEAM_BAR)).toHaveCount(0);
    await expect(page.getByText("Team callout")).toHaveCount(0);
    // Nothing waits on Lena's own desk, so the menu has no number: the team's is never left behind.
    await expect(queueNumber(page)).toHaveCount(0);
  };

  await logIn(page, "listener@floortest.test");
  await onOwn();
  await switchDesk(page, "Lena Listener", "Tia Teams");
  await onTeam();
  // Back from the team's desk: the page before was opened on their own.
  await page.goBack();
  await page.waitForURL(/\/dashboard\/settings/);
  await onTeam();
  await page.getByRole("navigation", { name: "Main" }).filter({ visible: true }).getByRole("link", { name: "Collections" }).click();
  await page.waitForURL(/\/dashboard\/collections/);
  await expect(page.locator("main").getByText("Team callout").first()).toBeVisible();
  await page.goto("/dashboard/review?view=list");
  await expect(queueNumber(page)).toHaveText(`${await waitingOnPage(page)} need review`);
  await page.goto("/dashboard/activity");
  await expect(page.getByRole("button", { name: "Filter: Team actions" })).toBeVisible();
  await page.goto("/dashboard/collections");

  await switchDesk(page, "Tia Teams", "Lena Listener");
  await onOwn();
  // Back twice from their own desk: Settings, then Collections, which was the team's when it was open.
  await page.goBack();
  await page.waitForURL(/\/dashboard\/settings/);
  await onOwn();
  await page.goBack();
  await page.waitForURL(/\/dashboard\/collections/);
  await expect(page.getByRole("heading", { name: "Collections", level: 1 })).toBeVisible();
  await onOwn();
  await page.goto("/dashboard/activity");
  await expect(page.getByRole("button", { name: "Filter: Your actions" })).toBeVisible();
});

test("someone who isn't on the team can't open its desk, by the switch or by its addresses", async ({ page, browser, baseURL }) => {
  test.setTimeout(180_000);
  // Lena opens the desk: her request, the desk's id and one of its addresses are what the outsider then tries.
  await page.setViewportSize(DESKTOP_SIZE);
  await logIn(page, "listener@floortest.test");
  const asked = page.waitForRequest((r) => r.method() === "POST" && !!r.headers()["next-action"] && new URL(r.url()).pathname === "/dashboard/settings");
  await switchDesk(page, "Lena Listener", "Tia Teams");
  const switched = await asked;
  const desk = (await page.context().cookies()).find((c) => c.name === "ft_desk")?.value;
  expect(desk, "Lena is on the team's desk").toBeTruthy();
  const callout = (await page.getByRole("navigation", { name: "Callouts" }).getByRole("link", { name: /^Team callout/ }).getAttribute("href"))!;
  expect(callout).toMatch(/^\/dashboard\/collections\/\d+$/);

  const sam = await secondBrowser(browser, baseURL);
  try {
    await sam.setViewportSize(DESKTOP_SIZE);
    await logIn(sam, "stranger@floortest.test");
    const nothingOfTheTeams = async () => {
      await sam.goto("/dashboard/floor");
      await expect(sam.getByRole("heading", { level: 1 })).toContainText("Sam");
      await expect(sam.getByText(TEAM_BAR)).toHaveCount(0);
      const html = await (await sam.request.get("/dashboard/review?view=list")).text();
      for (const word of ["Tia Teams", "Team callout", "Harbour Lights", "Sundown Theory", "Red Earth"]) expect(html, word).not.toContain(word);
    };
    // The switch isn't offered, and Lena's own request to it leaves Sam where he is.
    await sam.goto("/dashboard/settings");
    await expect(sam.getByRole("button", { name: /^Sign out/ }).first()).toBeVisible();
    await expect(sam.getByRole("button", { name: /^Switch desk/ })).toHaveCount(0);
    const { "next-action": action, "content-type": type } = switched.headers();
    const answer = await sam.request.post("/dashboard/settings", {
      headers: { "Next-Action": action, "Content-Type": type, Accept: "text/x-component", Origin: new URL(switched.url()).origin },
      data: switched.postDataBuffer()!,
      maxRedirects: 0,
    });
    expect(answer.status(), "the switch ran and answered").toBeLessThan(400);
    expect((await sam.context().cookies()).find((c) => c.name === "ft_desk")).toBeUndefined();
    await nothingOfTheTeams();
    // The team's callout answers as one that doesn't exist.
    for (const path of [callout, "/dashboard/collections/999999"]) {
      await sam.goto(path);
      await expect(sam.getByText("Team callout"), path).toHaveCount(0);
      await expect(sam.getByRole("heading", { name: "Nothing here" }), path).toBeVisible();
    }
    // The desk's id put in by hand opens Sam's own desk.
    await sam.context().addCookies([{ name: "ft_desk", value: desk!, url: baseURL! }]);
    await nothingOfTheTeams();
  } finally {
    await sam.context().close();
  }
});

test("a member who types Send's address on the team's desk lands on the Team page", async ({ page, browser, baseURL }) => {
  test.setTimeout(300_000);
  // The owner sends a track first, so there is one to look for.
  const title = `Team owner send ${Date.now().toString(36)}`;
  const tia = await secondBrowser(browser, baseURL);
  let receipt = "";
  try {
    await logInWithTwoStep(tia);
    // Its own test address, so this send never uses one of the hourly slots the other specs' sends to maxwell share.
    await tia.context().setExtraHTTPHeaders({ "x-vercel-forwarded-for": "203.0.113.24" });
    await tia.goto("/dashboard/send?to=maxwell");
    await tia.getByLabel("Choose WAV or MP3 files").setInputFiles({ name: "team.wav", mimeType: "audio/wav", buffer: wav(36) });
    // Once the file is read (length shown), so typing isn't undone when its details fill in.
    await expect(tia.getByText(/WAV · \d+:\d+/)).toBeVisible();
    await tia.getByRole("textbox", { name: "Title", exact: true }).fill(title);
    await tia.getByLabel("Artist").fill("Tia Teams");
    await tia.getByRole("group", { name: /^Genre/ }).getByRole("button").first().click();
    await tia.getByRole("group", { name: /^Mix/ }).getByRole("button", { name: "Mixed, not mastered" }).click();
    await tia.getByRole("group", { name: /^Release/ }).getByRole("button", { name: "Unreleased" }).click();
    await tia.getByRole("group", { name: /^AI use/ }).getByRole("button", { name: "None", exact: true }).click();
    await tia.getByRole("button", { name: /^Send to / }).click();
    await expect(tia.getByRole("link", { name: "Open your receipt" })).toBeVisible({ timeout: 180_000 });
    await tia.goto("/dashboard/send?all=1");
    receipt = (await tia.getByRole("link").filter({ hasText: title }).getAttribute("href"))!;
    expect(!!receipt, "the send has a receipt").toBe(true);
  } finally {
    await tia.context().close();
  }

  await logIn(page, "listener@floortest.test");
  // Sending is on: Lena's own desk opens the page.
  await page.goto("/dashboard/send");
  await expect(page).toHaveURL(/\/dashboard\/send$/);
  await expect(page.locator("#send-to")).toBeVisible();
  await switchDesk(page, "Lena Listener", "Tia Teams");
  for (const path of ["/dashboard/send", "/dashboard/send?all=1"]) {
    await page.goto(path);
    await expect(page, path).toHaveURL(/\/dashboard\/settings\/team\?denied=1/);
    await expect(page.getByRole("heading", { name: "Team", level: 1 }), path).toBeVisible();
    // Neither where they land nor the first answer, before any redirect, carries the send.
    for (const body of [await page.content(), await (await page.request.get(path, { maxRedirects: 0 })).text()]) {
      // Yes or no only: a failure must not print the receipt's address.
      expect(body.includes(title) || body.includes(receipt), path).toBe(false);
    }
  }
});

/** Signed in as staff, with the team's desk open to look at. */
async function viewTeamDesk(page: Page) {
  // Ops has its own address on the live site, so opening a desk is a move from one address to the other.
  const ops = `http://ops.localhost:${process.env.E2E_PORT || 3210}`;
  await opsLogIn(page, ops);
  await page.goto(`${ops}/admin/accounts?q=teams@floortest.test`);
  await page.getByRole("link", { name: /Tia Teams/ }).filter({ visible: true }).first().click();
  await page.getByRole("button", { name: "View their desk (read-only)" }).click();
  await page.waitForURL(/\/dashboard\/floor/);
}

test("staff viewing the team's desk see its Queue number, and an answer from there changes nothing", async ({ page }) => {
  await page.setViewportSize(DESKTOP_SIZE);
  await viewTeamDesk(page);
  await page.goto("/dashboard/review?view=list");
  await expect(page.getByRole("link", { name: "Exit view" })).toBeVisible();
  const waiting = await waitingOnPage(page);
  await expect(queueNumber(page)).toHaveText(`${waiting} need review`);
  const row = page.locator("[data-row]").first();
  const track = (await row.getAttribute("data-row"))!;
  const play = row.getByRole("button", { name: /^Play / });
  await hydrated(play);
  await play.click();
  const keep = page.getByRole("complementary", { name: "Playing" }).getByRole("button", { name: /^Keep/ });
  await expect(keep).toBeVisible();
  const refused = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.startsWith("/dashboard/"));
  await keep.click();
  expect((await refused).status()).toBe(303);
  await page.goto("/dashboard/review?view=list");
  await expect(page.locator(`[data-row="${track}"]`)).toBeVisible();
  expect(await waitingOnPage(page)).toBe(waiting);
  await expect(queueNumber(page)).toHaveText(`${waiting} need review`);

  // The phone's tabs say the same. "Exit view" goes back to Ops and takes the desk's number with it.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(queueNumber(page)).toHaveText(`, ${waiting} need review`);
  // The tests have no Ops address of their own to send it to, so it lands on the main one, where staff aren't signed in.
  const exit = page.waitForResponse((r) => new URL(r.url()).pathname === "/dashboard/exit-view");
  await page.getByRole("link", { name: "Exit view" }).click();
  const left = await exit;
  expect(left.status()).toBe(307);
  expect(new URL(left.headers().location, left.url()).pathname).toMatch(/^\/admin\/accounts\/\d+$/);
  await page.waitForURL(/\/ops-login(\?|$)/);
  await page.goto("/dashboard/review?view=list");
  await expect(page).toHaveURL(/\/login(\?|$)/);
  await expect(page.getByText("Admin view")).toHaveCount(0);
  await expect(queueNumber(page)).toHaveCount(0);
});

test("staff viewing the team's desk are not offered the comments or stems windows", async ({ page }) => {
  await viewTeamDesk(page);
  await page.goto("/dashboard/review?view=list");
  await expect(page.getByRole("link", { name: "Exit view" })).toBeVisible();
  const more = page.locator("[data-row]").first().getByRole("button", { name: /^More for / });
  await hydrated(more);
  await more.click();
  // The menu itself opens, and a team desk's own item is there: only the two windows are left out.
  await expect(page.getByRole("menuitem", { name: "Details" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: /shortlist/i })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Comment for the team" })).toHaveCount(0);
  await expect(page.getByRole("menuitem", { name: "Stems" })).toHaveCount(0);
});
