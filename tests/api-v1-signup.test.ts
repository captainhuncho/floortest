import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { testDataDir } from "./test-db";
import { inRequest } from "./request-scope";

// App sign-up and email confirmation (board #122): the website's createAccount makes the account, no tokens until the
// emailed code is used on the same install, and app sign-in to an unconfirmed email gets a code instead of tokens.
process.env.DATA_DIR = testDataDir("ft-v1-signup-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.RESEND_API_KEY;
delete process.env.VERCEL_ENV;
delete process.env.TURNSTILE_SECRET_KEY;

const PASSWORD = "plum-ferry-lantern-quartz-91";
let n = 0;
let ipN = 0;
const freshIp = () => `198.51.100.${++ipN}`;
const device = () => crypto.randomBytes(24).toString("base64url");

const post = async (route: string, data: Record<string, unknown>, ip = freshIp()) => {
  const mod = await import(`../src/app/api/v1/auth/${route}/route`);
  const res = (await inRequest(new Map(), ip, () =>
    mod.POST(new Request(`http://localhost/api/v1/auth/${route}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(data) })),
  )).answer as Response;
  return { status: res.status, json: await res.json() };
};

const details = (over: Record<string, unknown> = {}) => {
  n++;
  return { firstName: "App", lastName: `Tester${n}`, email: `appsign${n}@example.test`, handle: `appsign${n}`, password: PASSWORD, agree: true, deviceId: device(), ...over };
};

async function openSignup(on: boolean) {
  const { q } = await import("../src/lib/db");
  await q.run("INSERT INTO switches (key, on_, updated_at) VALUES ('open_signup', ?, ?) ON CONFLICT (key) DO UPDATE SET on_ = excluded.on_", on ? 1 : 0, Date.now());
  // Each test starts with the day's total of app confirmation emails at zero (the total cap has its own test).
  await q.run("DELETE FROM rate_events WHERE bucket = 'app_code_all'");
}

const userBy = async (email: string) => {
  const { q } = await import("../src/lib/db");
  return q.get<{ id: number; email_verified_at: number | null; terms_version: string | null; terms_accepted_at: number | null }>(
    "SELECT id, email_verified_at, terms_version, terms_accepted_at FROM users WHERE email = ?",
    email,
  );
};

/** The emailed code is stored after the answer; set it to one the test knows, for this install. */
async function knownCode(userId: number, deviceId: string, code = "123456") {
  const { q } = await import("../src/lib/db");
  const { env } = await import("../src/lib/env");
  const requester = crypto.createHash("sha256").update(`app:${deviceId}`).digest("hex");
  const hash = crypto.createHmac("sha256", env.secret).update(`${userId}:${code}`).digest("hex");
  let set = 0;
  for (let i = 0; i < 50 && !set; i++) {
    set = (await q.run("UPDATE sign_in_codes SET code_hash = ? WHERE user_id = ? AND requester = ?", hash, userId, requester)).changes;
    if (!set) await new Promise((r) => setTimeout(r, 20));
  }
  assert.ok(set, "a code was stored for this install");
  return code;
}

test("sign-up makes an unconfirmed account with the Terms recorded, and gives no tokens", async () => {
  await openSignup(true);
  const d = details();
  const r = await post("signup", d);
  assert.equal(r.status, 202);
  assert.equal(r.json.verify, true);
  assert.equal(r.json.accessToken, undefined, "no access token");
  assert.equal(r.json.refreshToken, undefined, "no refresh token");
  const u = await userBy(d.email);
  assert.ok(u, "account made");
  assert.equal(u!.email_verified_at, null, "not confirmed yet");
  const { termsVersion } = await import("../src/lib/legal-sharing");
  assert.equal(u!.terms_version, await termsVersion(), "current Terms version recorded");
  assert.ok(u!.terms_accepted_at, "Terms acceptance time recorded");
});

test("an email that already has an account gets exactly the same reply", async () => {
  await openSignup(true);
  const first = details();
  const a = await post("signup", first);
  const b = await post("signup", details({ email: first.email }));
  assert.equal(b.status, a.status);
  assert.deepEqual(b.json, a.json);
});

test("without the 18+ and Terms tick, nothing is made", async () => {
  await openSignup(true);
  const d = details({ agree: false });
  assert.equal((await post("signup", d)).status, 400);
  assert.equal(await userBy(d.email), undefined);
});

test("with open sign-up off, the app can't make an account (no invite in the app)", async () => {
  await openSignup(false);
  const { q } = await import("../src/lib/db");
  const slots = async () => Number((await q.get<{ n: number }>("SELECT COUNT(*) AS n FROM rate_events WHERE bucket = 'app_signup_all'"))!.n);
  const before = await slots();
  const d = details();
  const r = await post("signup", d);
  assert.equal(r.status, 400);
  assert.match(r.json.error, /invite-only/);
  assert.equal(await userBy(d.email), undefined);
  const failed = await q.get<{ n: number }>("SELECT COUNT(*) AS n FROM rate_events WHERE bucket = 'invite_fail_email' AND key = ?", d.email);
  assert.equal(Number(failed!.n), 0, "not counted as a failed invite");
  assert.equal(await slots(), before, "no daily slot used");
  await openSignup(true);
});

test("a throwaway email is refused", async () => {
  await openSignup(true);
  const d = details({ email: `x${n}@mailinator.com` });
  const r = await post("signup", d);
  assert.equal(r.status, 400);
  assert.equal(r.json.error, "Use a permanent email address.");
  assert.equal(await userBy(d.email), undefined);
});

test("sign-ups are capped per connection and per email", async () => {
  await openSignup(true);
  const { APP_SIGNUP_CAPS } = await import("../src/app/api/v1/auth/signup/route");
  const ip = freshIp();
  let last = 0;
  for (let i = 0; i <= APP_SIGNUP_CAPS.ipDay; i++) last = (await post("signup", details(), ip)).status;
  assert.equal(last, 429, "per connection");
  const email = details().email;
  for (let i = 0; i <= APP_SIGNUP_CAPS.emailDay; i++) last = (await post("signup", details({ email, handle: `capmail${i}x${n}` }))).status;
  assert.equal(last, 429, "per email");
});

test("the emailed code on the same install confirms the email and signs in; wrong install, wrong, reused codes don't", async () => {
  await openSignup(true);
  const d = details();
  await post("signup", d);
  const u = (await userBy(d.email))!;
  const code = await knownCode(u.id, d.deviceId);
  const failed = { error: "That code didn't work or has expired. Sign in again for a new code." };
  const other = await post("verify", { email: d.email, code, deviceId: device() });
  assert.equal(other.status, 401, "another install can't use it");
  assert.deepEqual(other.json, failed);
  const wrong = await post("verify", { email: d.email, code: "000000", deviceId: d.deviceId });
  assert.deepEqual(wrong.json, failed, "same answer for a wrong code");
  const ok = await post("verify", { email: d.email, code, deviceId: d.deviceId });
  assert.equal(ok.status, 200);
  assert.ok(ok.json.accessToken && ok.json.refreshToken, "tokens only now");
  assert.ok((await userBy(d.email))!.email_verified_at, "email confirmed");
  const again = await post("verify", { email: d.email, code, deviceId: d.deviceId });
  assert.deepEqual(again.json, failed, "used once");
  const none = await post("verify", { email: "nobody-here@example.test", code, deviceId: d.deviceId });
  assert.deepEqual(none.json, failed, "same answer for an email with no account");
});

test("an expired code and too many tries get the same answer", async () => {
  await openSignup(true);
  const { q } = await import("../src/lib/db");
  const failed = "That code didn't work or has expired. Sign in again for a new code.";
  const d = details();
  await post("signup", d);
  const u = (await userBy(d.email))!;
  const code = await knownCode(u.id, d.deviceId);
  await q.run("UPDATE sign_in_codes SET expires_at = ? WHERE user_id = ?", Date.now() - 1, u.id);
  assert.equal((await post("verify", { email: d.email, code, deviceId: d.deviceId })).json.error, failed, "expired");

  const e = details();
  await post("signup", e);
  const v = (await userBy(e.email))!;
  const good = await knownCode(v.id, e.deviceId);
  for (let i = 0; i < 5; i++) await post("verify", { email: e.email, code: "999999", deviceId: e.deviceId });
  const late = await post("verify", { email: e.email, code: good, deviceId: e.deviceId });
  assert.equal(late.json.error, failed, "the right code after five wrong ones is used up");
  assert.equal((await userBy(e.email))!.email_verified_at, null);
});

test("app sign-in to an unconfirmed email gets a code, not tokens; confirmed accounts sign in as before", async () => {
  await openSignup(true);
  const { q } = await import("../src/lib/db");
  const d = details();
  await post("signup", d);
  // Clear the sign-up's code, so the one set below is the one this sign-in sent.
  for (let i = 0; i < 50 && !(await q.run("DELETE FROM sign_in_codes WHERE user_id = (SELECT id FROM users WHERE email = ?)", d.email)).changes; i++) await new Promise((r) => setTimeout(r, 20));
  const login = await post("login", { email: d.email, password: PASSWORD, deviceId: d.deviceId });
  assert.equal(login.status, 403);
  assert.equal(login.json.needsVerify, true);
  assert.equal(login.json.accessToken, undefined);
  const u = (await userBy(d.email))!;
  const code = await knownCode(u.id, d.deviceId);
  const wrong = await post("verify", { email: d.email, code: "000000", deviceId: d.deviceId });
  assert.equal(wrong.status, 401, "a wrong code gets no tokens");
  assert.equal(wrong.json.accessToken, undefined);
  const { q: db } = await import("../src/lib/db");
  await db.run("UPDATE sign_in_codes SET expires_at = ? WHERE user_id = ?", Date.now() - 1, u.id);
  const expired = await post("verify", { email: d.email, code, deviceId: d.deviceId });
  assert.equal(expired.status, 401, "an expired code gets no tokens");
  assert.equal(expired.json.accessToken, undefined);
  assert.equal((await userBy(d.email))!.email_verified_at, null, "still unconfirmed");
  // Signing in again sends a fresh code; that one works.
  await db.run("DELETE FROM sign_in_codes WHERE user_id = ?", u.id);
  assert.equal((await post("login", { email: d.email, password: PASSWORD, deviceId: d.deviceId })).json.needsVerify, true);
  const fresh = await knownCode(u.id, d.deviceId, "654321");
  assert.equal((await post("verify", { email: d.email, code: fresh, deviceId: d.deviceId })).status, 200);
  const after = await post("login", { email: d.email, password: PASSWORD, deviceId: d.deviceId });
  assert.equal(after.status, 200, "confirmed: tokens as before");
  assert.ok(after.json.accessToken);
});

test("a taken link name gets the same reply whether or not the email has an account", async () => {
  await openSignup(true);
  const owner = details();
  await post("signup", owner);
  const existing = await post("signup", details({ email: owner.email, handle: owner.handle }));
  const fresh = await post("signup", details({ handle: owner.handle }));
  assert.equal(existing.status, fresh.status);
  assert.deepEqual(existing.json, fresh.json);
});

/** Waits for the after-answer work, then counts this account's stored codes. */
async function codesFor(userId: number) {
  const { q } = await import("../src/lib/db");
  await new Promise((r) => setTimeout(r, 300));
  return Number((await q.get<{ n: number }>("SELECT COUNT(*) AS n FROM sign_in_codes WHERE user_id = ?", userId))!.n);
}

test("signing in again on the same install keeps the live code, and confirmation emails are capped per account", async () => {
  await openSignup(true);
  const { APP_CODE_CAPS } = await import("../src/lib/app-email-code");
  const d = details();
  await post("signup", d);
  const u = (await userBy(d.email))!;
  const code = await knownCode(u.id, d.deviceId);
  await post("login", { email: d.email, password: PASSWORD, deviceId: d.deviceId });
  assert.equal(await codesFor(u.id), 1, "no second code for the same install");
  assert.equal((await post("verify", { email: d.email, code: "000000", deviceId: d.deviceId })).status, 401);
  // Other installs each ask for a code; past the hourly cap nothing more is stored or sent.
  for (let i = 0; i < APP_CODE_CAPS.hour + 2; i++) await post("login", { email: d.email, password: PASSWORD, deviceId: device() });
  assert.equal(await codesFor(u.id), APP_CODE_CAPS.hour, "capped per hour, the sign-up's code included");
  const ok = await post("verify", { email: d.email, code, deviceId: d.deviceId });
  assert.equal(ok.status, 200, "the first code still works, its tries not reset");
});

test("wrong codes are capped per email per day as well as per hour", async () => {
  await openSignup(true);
  const { q } = await import("../src/lib/db");
  const { APP_VERIFY_CAPS } = await import("../src/app/api/v1/auth/verify/route");
  const d = details();
  await post("signup", d);
  const u = (await userBy(d.email))!;
  const code = await knownCode(u.id, d.deviceId);
  const earlier = Date.now() - 2 * 3_600_000;
  for (let i = 0; i < APP_VERIFY_CAPS.emailDay; i++) await q.run("INSERT INTO rate_events (bucket, key, created_at) VALUES ('app_verify_email_day', ?, ?)", d.email, earlier);
  const r = await post("verify", { email: d.email, code, deviceId: d.deviceId });
  assert.equal(r.status, 429);
  assert.match(r.json.error, /tomorrow/);
  assert.equal(r.json.accessToken, undefined);
  assert.equal((await userBy(d.email))!.email_verified_at, null);
});

test("an app session on an unconfirmed email can't refresh: it's told to confirm", async () => {
  await openSignup(true);
  const { q } = await import("../src/lib/db");
  const { issueAppSession } = await import("../src/lib/app-auth");
  const d = details();
  await post("signup", d);
  const u = (await userBy(d.email))!;
  const { refreshToken } = await issueAppSession(u.id, "test");
  const r = await post("refresh", { refreshToken });
  assert.equal(r.status, 403);
  assert.equal(r.json.needsVerify, true);
  assert.equal(r.json.accessToken, undefined);
  await q.run("UPDATE users SET email_verified_at = ? WHERE id = ?", Date.now(), u.id);
  const again = await issueAppSession(u.id, "test");
  const ok = await post("refresh", { refreshToken: again.refreshToken });
  assert.equal(ok.status, 200, "confirmed accounts refresh as before");
  assert.ok(ok.json.accessToken);
});

test("app confirmation emails stop at the daily total and per connection, so they can't use up the account email share", async () => {
  await openSignup(true);
  const { q } = await import("../src/lib/db");
  const { APP_CODE_CAPS } = await import("../src/lib/app-email-code");
  const { MAIL_LIMITS, MAIL_RESERVED_SHARE } = await import("../src/lib/mail-quota");
  assert.equal(APP_CODE_CAPS.allDay, Math.max(10, Math.floor((MAIL_LIMITS.day * MAIL_RESERVED_SHARE) / 2)), "half the kept share");
  assert.ok(APP_CODE_CAPS.allDay < MAIL_LIMITS.day * MAIL_RESERVED_SHARE, "under the kept share");
  const earlier = Date.now() - 3_600_000;
  for (let i = 0; i < APP_CODE_CAPS.allDay; i++) await q.run("INSERT INTO rate_events (bucket, key, created_at) VALUES ('app_code_all', 'all', ?)", earlier);
  const d = details();
  assert.equal((await post("signup", d)).status, 202, "the reply doesn't change");
  assert.equal(await codesFor((await userBy(d.email))!.id), 0, "no code stored or sent past the daily total");
  await q.run("DELETE FROM rate_events WHERE bucket = 'app_code_all'");

  const ip = freshIp();
  for (let i = 0; i < APP_CODE_CAPS.ipDay; i++) await q.run("INSERT INTO rate_events (bucket, key, created_at) VALUES ('app_code_ip', ?, ?)", ip, earlier);
  const e = details();
  assert.equal((await post("signup", e, ip)).status, 202);
  assert.equal(await codesFor((await userBy(e.email))!.id), 0, "no code past the connection's daily cap");
});

test("the heads-up to an email that already has an account counts against the same daily total", async () => {
  await openSignup(true);
  const { q } = await import("../src/lib/db");
  const { APP_CODE_CAPS } = await import("../src/lib/app-email-code");
  const owner = details();
  await post("signup", owner);
  await new Promise((r) => setTimeout(r, 300));
  const notices = async () => Number((await q.get<{ n: number }>("SELECT COUNT(*) AS n FROM outbox WHERE to_email = ? AND subject LIKE 'Someone tried to sign up%'", owner.email))!.n);
  const earlier = Date.now() - 3_600_000;
  for (let i = 0; i < APP_CODE_CAPS.allDay; i++) await q.run("INSERT INTO rate_events (bucket, key, created_at) VALUES ('app_code_all', 'all', ?)", earlier);
  const r = await post("signup", details({ email: owner.email }));
  assert.equal(r.status, 202, "same answer");
  await new Promise((res) => setTimeout(res, 300));
  assert.equal(await notices(), 0, "no heads-up past the daily total");
  await q.run("DELETE FROM rate_events WHERE bucket = 'app_code_all'");
  await post("signup", details({ email: owner.email }));
  await new Promise((res) => setTimeout(res, 300));
  assert.equal(await notices(), 1, "under the total it's sent");
});

test("signing in to an unconfirmed email sends its code under the same caps", async () => {
  await openSignup(true);
  const { q } = await import("../src/lib/db");
  const { APP_CODE_CAPS } = await import("../src/lib/app-email-code");
  const d = details();
  await post("signup", d);
  const u = (await userBy(d.email))!;
  await codesFor(u.id);
  await q.run("DELETE FROM sign_in_codes WHERE user_id = ?", u.id);
  for (let i = 0; i < APP_CODE_CAPS.allDay; i++) await q.run("INSERT INTO rate_events (bucket, key, created_at) VALUES ('app_code_all', 'all', ?)", Date.now() - 3_600_000);
  assert.equal((await post("login", { email: d.email, password: PASSWORD, deviceId: device() })).json.needsVerify, true);
  assert.equal(await codesFor(u.id), 0, "no code past the daily total");
  await q.run("DELETE FROM rate_events WHERE bucket = 'app_code_all'");
  await post("login", { email: d.email, password: PASSWORD, deviceId: device() });
  assert.equal(await codesFor(u.id), 1, "under it, one code");
});
