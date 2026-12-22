import { test } from "node:test";
import assert from "node:assert/strict";
import { agreeTerms } from "./agree-terms";
import { stubBrowserParts } from "./browser-parts";
import { testDataDir } from "./test-db";
import { inRequest } from "./request-scope";

// Settings, Team: a Member sees who is on the desk by name and role. Other people's emails, waiting invites and who has
// no two-step sign-in are for the owner and A&R / Admins, and never reach a Member's browser.
process.env.DATA_DIR = testDataDir("ft-team-page-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.RESEND_API_KEY;
delete process.env.VERCEL_ENV;
delete process.env.ADMIN_EMAILS;

stubBrowserParts();

const IP = "203.0.113.94";
const T = Date.now();
const TWO_STEP = "Works as a member until they turn on two-step sign-in";
type Jar = Map<string, string>;

async function person(name: string, twoStep: boolean) {
  const { q } = await import("../src/lib/db");
  const id = Number((await q.get<{ id: number }>(
    "INSERT INTO users (email, password_hash, name, handle, plan, kind, tz, created_at, email_verified_at, totp_enabled_at) VALUES (?, 'h', ?, ?, 'team', 'dj', 'UTC', ?, ?, ?) RETURNING id",
    `${name}@example.test`, name, `teampage${name}`, T, T, twoStep ? T : null,
  ))!.id);
  await agreeTerms(id);
  const jar: Jar = new Map();
  const { createSession } = await import("../src/lib/auth");
  await inRequest(jar, IP, () => createSession(id));
  return { id, jar };
}

/** Everything the page sends, as text: what shows and what it hands to its forms. */
async function page(jar: Jar) {
  const { default: Team } = await import("../src/app/dashboard/settings/team/page");
  const { answer } = await inRequest(jar, IP, () => Team({ searchParams: Promise.resolve({}) }), { dropAfter: true });
  assert.ok(answer, "the page opens");
  return JSON.stringify(answer);
}

test("a Member's Team page holds names only; the owner's holds every email, the waiting invite and the two-step note", async () => {
  const { q } = await import("../src/lib/db");
  await q.run("INSERT INTO switches (key, on_, updated_at) VALUES ('teams', 1, ?) ON CONFLICT (key) DO UPDATE SET on_ = 1", T);
  const [owner, member, other, admin] = [await person("olive", true), await person("mina", false), await person("tomas", false), await person("ada", false)];
  for (const [who, role] of [[member, "member"], [other, "member"], [admin, "admin"]] as const)
    await q.run("INSERT INTO account_members (account_id, user_id, role, created_at) VALUES (?, ?, ?, ?)", owner.id, who.id, role, T);
  const { setDesk } = await import("../src/lib/auth");
  for (const viewer of [member, admin]) await inRequest(viewer.jar, IP, () => setDesk(owner.id));
  const beforeInvite = await page(member.jar);
  // Four people and one invite: every one of the plan's five seats is taken.
  await q.run(
    "INSERT INTO account_invites (account_id, email, role, token_hash, invited_by, created_at, expires_at) VALUES (?, 'waiting@example.test', 'member', 'hash-team-page', ?, ?, ?)",
    owner.id, owner.id, T, T + 86_400_000,
  );

  const seen = await page(member.jar);
  assert.ok(seen.includes("People (4 of 5 seats)"), "the seat line is the people on the list");
  assert.equal(seen, beforeInvite, "an invite changes nothing a Member is sent, the seat line included");
  for (const name of ["olive", "tomas", "ada"]) assert.ok(seen.includes(`"${name}"`), `${name} shows by name`);
  assert.ok(seen.includes("mina@example.test"), "their own email shows");
  for (const email of ["olive", "tomas", "ada", "waiting"]) assert.ok(!seen.includes(`${email}@example.test`), `${email}'s email is not sent`);
  assert.ok(!seen.includes("waiting to join"), "no invite is counted");
  assert.ok(!seen.includes(TWO_STEP), "nor who has no two-step sign-in");

  // An A&R / Admin without two-step sign-in works as a Member, and sees the note about themselves only.
  const asMember = await page(admin.jar);
  assert.ok(asMember.includes("ada@example.test") && asMember.includes(TWO_STEP), "their own email and note show");
  for (const email of ["olive", "mina", "tomas", "waiting"]) assert.ok(!asMember.includes(`${email}@example.test`), `${email}'s email is not sent`);
  await q.run("UPDATE users SET totp_enabled_at = ? WHERE id = ?", T, admin.id);
  const asAdmin = await page(admin.jar);
  for (const email of ["olive", "mina", "tomas", "ada", "waiting"]) assert.ok(asAdmin.includes(`${email}@example.test`), `an A&R / Admin sees ${email}'s email`);
  await q.run("UPDATE users SET totp_enabled_at = NULL WHERE id = ?", admin.id);

  const full = await page(owner.jar);
  for (const email of ["olive", "mina", "tomas", "ada", "waiting"]) assert.ok(full.includes(`${email}@example.test`), `the owner sees ${email}'s email`);
  assert.ok(full.includes("1 waiting to join"));
  assert.ok(full.includes("All seats are in use"), "the invite holds the last seat");
  assert.ok(full.includes(TWO_STEP));
});

test("a Member's seat line stays the people on the list while an invite runs out", async (t) => {
  const { q } = await import("../src/lib/db");
  const [owner, member] = [await person("otis", true), await person("mara", false)];
  await q.run("INSERT INTO account_members (account_id, user_id, role, created_at) VALUES (?, ?, 'member', ?)", owner.id, member.id, T);
  const { setDesk } = await import("../src/lib/auth");
  await inRequest(member.jar, IP, () => setDesk(owner.id));
  const expires = Date.now() + 60_000;
  await q.run(
    "INSERT INTO account_invites (account_id, email, role, token_hash, invited_by, created_at, expires_at) VALUES (?, 'late@example.test', 'member', 'hash-team-late', ?, ?, ?)",
    owner.id, owner.id, T, expires,
  );
  /** The page made with a clock that moves on a millisecond each time it's read, and how often it was read. */
  const startedAt = async (at: number) => {
    let reads = 0;
    const clock = t.mock.method(Date, "now", () => at + reads++);
    const text = await page(member.jar).finally(() => clock.mock.restore());
    return { text, reads };
  };
  // Across these starts the invite runs out at every point while the page is being made, between its two counts included.
  // The test database reads the clock too, so the reads are counted first.
  const { reads } = await startedAt(expires - 30_000);
  for (let before = reads + 10; before > 0; before--)
    assert.ok((await startedAt(expires - before)).text.includes("People (2 of 5 seats)"), `started ${before} ms before it runs out`);
});
