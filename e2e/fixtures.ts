import { expect, test as base, type Locator, type Page, type Route } from "@playwright/test";

/**
 * Waits until React owns `target` and has run a frame of effects. A page can show a button as server HTML a moment
 * before React attaches its handler, so under load a click or key press can land in that gap and do nothing (1 Nov:
 * the Queue's K in shortcuts.spec.ts; Security's "Set up" in teams.spec.ts). Wait for this before the first press on a
 * freshly loaded page. Limit: "__reactProps" is React's own internal key on a hydrated element, not a public API; a
 * React upgrade could rename it, and then this fails every run (it never passes silently).
 */
export async function hydrated(target: Locator) {
  await expect(target).toBeVisible();
  await expect.poll(() => target.evaluate((el) => Object.keys(el).some((k) => k.startsWith("__reactProps")))).toBe(true);
  await target.page().evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
}

/**
 * Stands in for Cloudflare's Turnstile script (the test machine may not reach Cloudflare): renders the widget's
 * hidden field with Cloudflare's documented dummy token, like the always-pass test keys do. The server-side rules
 * (no token after repeated failures = refused) are still exercised for real.
 */
export const FAKE_TURNSTILE = `
window.turnstile = {
  render(el) {
    const box = document.createElement("div");
    box.setAttribute("data-testid", "turnstile");
    const input = document.createElement("input");
    input.type = "hidden"; input.name = "cf-turnstile-response"; input.value = "XXXX.DUMMY.TOKEN.XXXX";
    box.appendChild(input); el.appendChild(box);
    return "fake-" + Math.random();
  },
  execute() {}, reset() {}, remove() {},
};`;

/**
 * The test page's setup, for pages a test opens in its own browser context too (a second person signing in): the saved
 * banner choice and the fake bot check. Without the fake check, a sign-in that needs it (after the guards spec's wrong
 * tries) waits for Cloudflare's real script and never lands.
 */
export async function preparePage(page: Page, baseURL?: string) {
  // A saved banner choice, so the cookie banner never covers what the tests click.
  await page.context().addCookies([{ name: "ft_consent", value: "rejected", url: baseURL ?? "http://localhost:3000" }]);
  await page.route("https://challenges.cloudflare.com/turnstile/v0/api.js*", (route) => route.fulfill({ contentType: "text/javascript", body: FAKE_TURNSTILE }));
}

export const test = base.extend({
  page: async ({ page, baseURL }, use) => {
    await preparePage(page, baseURL ?? undefined);
    // Every response sends Cross-Origin-Opener-Policy: same-origin, so the first visit from the blank tab moves the page
    // to a new browser process, and Playwright's focus emulation doesn't follow it (document.hasFocus() turns false and
    // focus events stop firing, so the bot check, which starts on focus, never loads). Make that move here, then give the
    // page focus back. Real visitors keep their window's focus; this only affects the test browser.
    await page.goto("/api/health");
    await page.bringToFront();
    await use(page);
  },
});
export { expect } from "@playwright/test";

/**
 * The next Keep, Not for me or Undo the Queue sends. Take it before the press and wait for its `response()` after, so a
 * test never leaves the page with the save still on its way. Not the empty request a track's page sends as it opens.
 */
export const answerSent = (page: Page) =>
  page.waitForRequest((r) => r.method() === "POST" && new URL(r.url()).pathname === "/dashboard/review" && r.postData() !== "[]");

/**
 * Keeps the player on the track a test put on: other specs send tracks of 2 seconds, and the music would move on before
 * a slow machine has looked. The track starts again at its end; for a real end, turn `loop` off on `window.sound` (the
 * one after it is held again). Call it before the page is opened.
 */
export const holdSound = (page: Page) =>
  page.addInitScript(() => {
    const Sound = window.Audio;
    window.Audio = function (src?: string) {
      const a = new Sound(src);
      a.loop = true;
      a.addEventListener("ended", () => (a.loop = true));
      (window as unknown as { sound: HTMLAudioElement }).sound = a;
      return a;
    } as unknown as typeof Audio;
  });

/**
 * Leaves out the round Next.js badge, which is drawn only in development, over the bottom left corner: on a tablet that
 * is the left end of the player, and it takes the press. Nobody using the site has it. Call it before the first page.
 */
export const noBadge = (page: Page) =>
  page.addInitScript(() => {
    const style = new CSSStyleSheet();
    style.replaceSync("nextjs-portal { display: none !important; }");
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, style];
  });

/** What the app answers when a track's sound is asked for. The browser keeps no copy, so every try really asks. */
export async function audioAnswers(page: Page) {
  const now = { answer: "sound" as "sound" | "offline" | "gone" | "never" };
  await page.route(/\/api\/tracks\/\d+\/audio/, async (route: Route) => {
    if (now.answer === "never") return;
    if (now.answer === "offline") return route.abort("internetdisconnected");
    if (now.answer === "gone") return route.fulfill({ status: 404, body: "Not found" });
    const res = await route.fetch();
    await route.fulfill({ response: res, headers: { ...res.headers(), "cache-control": "no-store" } });
  });
  return now;
}

/** A short, valid WAV with a kick-drum pulse, so in-browser analysis has something real to read. */
export function wav(seconds = 6) {
  const rate = 22050;
  const n = rate * seconds;
  const beat = (60 / 124) * rate;
  const buf = Buffer.alloc(44 + n * 2);
  buf.write("RIFF", 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write("WAVE", 8); buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22); buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write("data", 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) {
    const t = (i % beat) / rate;
    buf.writeInt16LE(Math.round(Math.sin(2 * Math.PI * (50 + 120 * Math.exp(-t * 30)) * t) * Math.exp(-t * 9) * 29000), 44 + i * 2);
  }
  return buf;
}

/** Password of the seeded test accounts (scripts/seed.ts): the demo receiver and the test listeners. */
/**
 * The Queue is parked on desktop (owner, 25 Nov): from 1024px the Review Queue shows the List only. Tests of the Queue
 * itself run at this width, a tablet's, where it still shows; DESKTOP_SIZE puts the window back (Desktop Chrome's own).
 */
export const QUEUE_SIZE = { width: 1000, height: 800 };
export const DESKTOP_SIZE = { width: 1280, height: 720 };

export const TEST_PASSWORD = "floortest-demo";

/** Logs a seeded test account in and waits for the dashboard. */
export async function logIn(page: Page, email: string) {
  await page.goto("/login");
  await submitLogin(page, email, /\/dashboard\//);
}

/** Fills the log-in form already on screen; if the human check appears (see the guards spec), logs in again with it. */
export async function submitLogin(page: Page, email: string, landing: RegExp, password = TEST_PASSWORD) {
  await page.getByLabel("Email").fill(email);
  await page.getByRole("textbox", { name: "Password" }).fill(password);
  await page.getByRole("button", { name: "Log in" }).click();
  const dashboard = page.waitForURL(landing, { timeout: 60_000 }).then(() => "in" as const);
  const check = page.getByTestId("turnstile").waitFor({ state: "attached", timeout: 60_000 }).then(() => "check" as const, () => "none" as const);
  // The check may already be on screen with a token (then the first click got through): retry only if still here.
  const first = await Promise.race([dashboard, check]).catch(async (e) => {
    // Neither the landing page nor the check came: say where the page is and what it shows, so the failure names its cause.
    const alert = await page.getByRole("alert").filter({ hasText: /\S/ }).allInnerTexts().catch(() => []);
    throw new Error(`Log-in as ${email} didn't land: still on ${page.url()}; alert: ${alert.join(" | ") || "none"}`, { cause: e });
  });
  if (first === "check" && !(await page.waitForURL(landing, { timeout: 5_000 }).then(() => true, () => false))) {
    await page.getByRole("textbox", { name: "Password" }).fill(password);
    await page.getByRole("button", { name: "Log in" }).click();
    await page.waitForURL(landing);
  }
  await dashboard.catch(() => {});
}

/** What the guided sign-up asks, one screen at a time. `kind` is the role's label as shown ("DJ", "Producer / DJ"). */
export type NewAccount = { kind: string; first: string; last: string; handle: string; email: string; password: string };

/**
 * Walks the guided sign-up (/signup): the welcome story (skipped to its end), name, link, role, email and password, then "Create my link". With
 * `finish` (the default) it also goes through check-your-email, skips the photo and opens the desk; without it, it
 * stops after "Create my link" so a test can read the answer.
 */
export async function signUp(page: Page, a: NewAccount, { finish = true }: { finish?: boolean } = {}) {
  await page.goto("/signup");
  // The welcome story plays first; its end card is the only place that asks.
  await page.getByRole("button", { name: "Skip to the end" }).click();
  await page.getByRole("button", { name: "Claim your link" }).click();
  await page.getByLabel("First name").fill(a.first);
  await page.getByLabel("Surname").fill(a.last);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Username").fill(a.handle);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("radio", { name: a.kind, exact: true }).check();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Email").fill(a.email);
  await page.getByRole("textbox", { name: "Password" }).fill(a.password);
  await page.getByRole("checkbox", { name: /18 or over/ }).check();
  await page.getByRole("button", { name: "Create my link" }).click();
  if (!finish) return;
  await page.waitForURL(/\/signup\/ready/);
  // An invite's code proves the email, so "Check your email" only shows when there's a link to tap.
  await expect(page.getByRole("heading", { name: /Check your email|Add your photo/ })).toBeVisible();
  if (await page.getByRole("heading", { name: "Check your email" }).isVisible()) await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Skip for now" }).click();
  await expect(page.getByRole("heading", { name: "Your link is ready." })).toBeVisible();
  await page.getByRole("link", { name: "Go to your desk" }).click();
  await page.waitForURL(/\/dashboard\/floor\?welcome=1/);
}
