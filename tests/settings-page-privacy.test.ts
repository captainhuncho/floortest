import { test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { agreeTerms } from "./agree-terms";
import { testDataDir } from "./test-db";
import { inRequest } from "./request-scope";

// Settings on a team's desk: what a teammate's browser is sent is the same whether or not the owner uses two-step.
process.env.DATA_DIR = testDataDir("ft-settings-page-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.RESEND_API_KEY;
delete process.env.VERCEL_ENV;
delete process.env.ADMIN_EMAILS;

// These files need the browser's React build; the page only passes them props.
const BROWSER_FILES = ["/SettingsMenu", "/PauseRow", "/PlanRow", "/HelpRows", "/ThemeSwitch"];
const NAMES = ["SettingsMenu", "PauseRow", "PlanRow", "SwitchDeskRow", "FeedbackRow", "ShortcutsRow", "ThemeSwitch"];
const stub = `data:text/javascript,${NAMES.map((n) => `export const ${n} = () => null;`).join("")}`;
registerHooks({ resolve: (specifier, context, next) => (BROWSER_FILES.some((f) => specifier.endsWith(f)) ? { url: stub, shortCircuit: true } : next(specifier, context)) });

const IP = "203.0.113.95";
const T = Date.now();
type Jar = Map<string, string>;

async function person(name: string) {
  const { q } = await import("../src/lib/db");
  const id = Number((await q.get<{ id: number }>(
    "INSERT INTO users (email, password_hash, name, handle, plan, kind, tz, created_at, email_verified_at) VALUES (?, 'h', ?, ?, 'team', 'dj', 'UTC', ?, ?) RETURNING id",
    `${name}@example.test`, name, `settingspage${name}`, T, T,
  ))!.id);
  await agreeTerms(id);
  const jar: Jar = new Map();
  const { createSession } = await import("../src/lib/auth");
  await inRequest(jar, IP, () => createSession(id));
  return { id, jar };
}

/** Everything the page sends, as text: what shows and what it hands to its client parts. */
async function page(jar: Jar) {
  const { default: Settings } = await import("../src/app/dashboard/settings/(index)/page");
  const { answer } = await inRequest(jar, IP, () => Settings(), { dropAfter: true });
  assert.ok(answer, "the page opens");
  return JSON.stringify(answer);
}

test("a teammate's Settings page is the same whether or not the owner has two-step sign-in", async () => {
  const { q } = await import("../src/lib/db");
  await q.run("INSERT INTO switches (key, on_, updated_at) VALUES ('teams', 1, ?) ON CONFLICT (key) DO UPDATE SET on_ = 1", T);
  const [owner, member, admin] = [await person("olive"), await person("mina"), await person("ada")];
  const { setDesk } = await import("../src/lib/auth");
  for (const [who, role] of [[member, "member"], [admin, "admin"]] as const) {
    await q.run("INSERT INTO account_members (account_id, user_id, role, created_at) VALUES (?, ?, ?, ?)", owner.id, who.id, role, T);
    await inRequest(who.jar, IP, () => setDesk(owner.id));
  }
  const before = [await page(member.jar), await page(admin.jar)];
  for (const seen of before) assert.ok(seen.includes('"canDelete":false'), "they are on the team's desk, not their own");
  assert.ok((await page(owner.jar)).includes('"twoFactor":false'));

  await q.run("UPDATE users SET totp_enabled_at = ? WHERE id = ?", T, owner.id);
  assert.ok((await page(owner.jar)).includes('"twoFactor":true'), "the owner's own page still asks for their code");
  assert.deepEqual([await page(member.jar), await page(admin.jar)], before, "nothing a teammate is sent changes");
});
