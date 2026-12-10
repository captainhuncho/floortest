import { test } from "node:test";
import assert from "node:assert/strict";
import { testDataDir } from "./test-db";
// Gives server code the server build of next/navigation, as Next's bundler does.
import { inRequest, type Jar } from "./request-scope";
import { agreeTerms } from "./agree-terms";

// Removing Google sign-in asks for the same check as other sensitive changes: the password, and the two-step code
// when it's on.
process.env.DATA_DIR = testDataDir("ft-google-unlink-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.RESEND_API_KEY;
delete process.env.VERCEL_ENV;

const PASSWORD = "plum-orbit-lantern-42";

let n = 0;
async function person(twoStep: string | null) {
  const { q, now } = await import("../src/lib/db");
  const { sealSecret } = await import("../src/lib/totp");
  const { hashPassword } = await import("../src/lib/password-hash");
  const { createSession } = await import("../src/lib/auth");
  n++;
  const id = Number((await q.get<{ id: number }>(
    "INSERT INTO users (email, password_hash, name, handle, plan, kind, tz, created_at, email_verified_at, totp_secret, totp_enabled_at, google_sub, google_linked_at) VALUES (?, ?, ?, ?, 'free', 'dj', 'UTC', ?, ?, ?, ?, ?, ?) RETURNING id",
    `unlink${n}@example.test`, await hashPassword(PASSWORD), `Unlink ${n}`, `unlink${n}`, now(), now(),
    twoStep ? sealSecret(twoStep, process.env.APP_SECRET!) : null, twoStep ? now() : null, `google-sub-${n}`, now(),
  ))!.id);
  await agreeTerms(id);
  const jar: Jar = new Map();
  await inRequest(jar, "203.0.113.49", () => createSession(id));
  const remove = async (fields: Record<string, string>) => {
    const { disconnectGoogle } = await import("../src/app/dashboard/actions/security");
    const form = new FormData();
    for (const [k, v] of Object.entries(fields)) form.set(k, v);
    return (await inRequest(jar, "203.0.113.49", () => disconnectGoogle({}, form), { dropAfter: true })).answer as { ok?: true; error?: string } | undefined;
  };
  const linked = async () => !!(await q.get<{ s: string | null }>("SELECT google_sub AS s FROM users WHERE id = ?", id))?.s;
  return { id, remove, linked };
}

test("two-step on: the password alone doesn't remove Google; a wrong code doesn't either; the right pair does", async () => {
  const { newTotpSecret, totpCode, currentStep } = await import("../src/lib/totp");
  const { PASSWORD_OR_CODE_WRONG } = await import("../src/lib/step-up");
  const secret = newTotpSecret();
  const a = await person(secret);
  const alone = await a.remove({ password: PASSWORD });
  assert.equal(alone?.error, PASSWORD_OR_CODE_WRONG, "refused without the code");
  assert.ok(await a.linked());
  const wrong = await a.remove({ password: PASSWORD, code: "000000" });
  assert.equal(wrong?.error, PASSWORD_OR_CODE_WRONG, "refused with a wrong code");
  assert.ok(await a.linked());
  // A wrong password with a right code gets the same answer, so it never says which one was wrong.
  const badPassword = await a.remove({ password: "not-the-password", code: totpCode(secret, currentStep()) });
  assert.equal(badPassword?.error, PASSWORD_OR_CODE_WRONG, "refused with a wrong password");
  assert.ok(await a.linked());
  assert.deepEqual(await a.remove({ password: PASSWORD, code: totpCode(secret, currentStep()) }), { ok: true });
  assert.equal(await a.linked(), false);
});

test("two-step off: a wrong password is refused, the right one removes Google", async () => {
  const { PASSWORD_WRONG } = await import("../src/lib/step-up");
  const a = await person(null);
  const wrong = await a.remove({ password: "not-the-password" });
  assert.equal(wrong?.error, PASSWORD_WRONG);
  assert.ok(await a.linked());
  assert.deepEqual(await a.remove({ password: PASSWORD }), { ok: true });
  assert.equal(await a.linked(), false);
});

test("wrong tries here count against the shared step-up limit", async () => {
  const { stepUp } = await import("../src/lib/step-up");
  const a = await person(null);
  for (let i = 0; i < 9; i++) await stepUp(a.id, "wrong", "");
  assert.ok((await a.remove({ password: "wrong" }))?.error, "the 10th try is refused for the password");
  const after = await a.remove({ password: PASSWORD });
  assert.deepEqual(after, { error: "Too many tries. Wait an hour and try again." }, "the 11th, right password included, hits the limit");
  assert.ok(await a.linked());
});

test("the Security page reads when Google was linked from the person's own row, and passes only the date", async () => {
  const fs = await import("node:fs");
  const src = fs.readFileSync("src/app/dashboard/settings/security/page.tsx", "utf8");
  // The session's user row (USER_COLUMNS) has no Google fields, so the page reads it itself: one bound query, own row.
  assert.match(src, /SELECT google_linked_at AS at FROM users WHERE id = \?", user\.actor_id\)/);
  assert.match(src, /connectedAt=\{linkedAt \? new Intl\.DateTimeFormat/);
  assert.ok(!/user\.google_linked_at/.test(src), "never the session row's missing field");
  assert.ok(!/google_sub/.test(src), "the Google id never reaches the page");
  // And the column it reads is really set by linking and cleared by unlinking.
  const { q } = await import("../src/lib/db");
  const a = await person(null);
  const at = async () => (await q.get<{ at: number | null }>("SELECT google_linked_at AS at FROM users WHERE id = ?", a.id))?.at;
  assert.ok(await at(), "linked: a date to show");
  assert.deepEqual(await a.remove({ password: PASSWORD }), { ok: true });
  assert.equal(await at(), null, "unlinked: Connect Google");
});

test("on a team desk the Security page is the owner's alone: a member is sent away before anything is read", async () => {
  const { q, now } = await import("../src/lib/db");
  const { createSession, DESK_COOKIE, requireRole } = await import("../src/lib/auth");
  await q.run("INSERT INTO switches (key, on_, updated_at) VALUES ('teams', 1, ?) ON CONFLICT (key) DO UPDATE SET on_ = 1", now());
  const owner = await person(null);
  await q.run("UPDATE users SET plan = 'team' WHERE id = ?", owner.id);
  const member = await person(null);
  await q.run("INSERT INTO account_members (account_id, user_id, role, created_at) VALUES (?, ?, 'member', ?)", owner.id, member.id, now());
  const jar: Jar = new Map();
  await inRequest(jar, "203.0.113.49", () => createSession(member.id));
  jar.set(DESK_COOKIE, String(owner.id));
  // The page starts with requireRole("owner"): on the owner's desk a member never gets past it.
  assert.equal((await inRequest(jar, "203.0.113.49", () => requireRole("owner"), { dropAfter: true })).redirect, "/dashboard/settings/team?denied=1");
  // On their own desk they are the owner, and actor_id is their own id: the row the page reads is theirs.
  jar.delete(DESK_COOKIE);
  const own = (await inRequest(jar, "203.0.113.49", () => requireRole("owner"), { dropAfter: true })).answer as { id: number; actor_id: number };
  assert.equal(own.actor_id, member.id);
  assert.equal(own.id, member.id);
});
