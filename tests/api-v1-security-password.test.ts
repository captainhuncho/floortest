import { mock, test } from "node:test";
import crypto from "node:crypto";
import assert from "node:assert/strict";
import { testDataDir } from "./test-db";
import { inRequest } from "./request-scope";

// The app's Sign-in and security screen, Phase B (a) (board #470): change password, and "Set a password" by email.
// Matches the website's rules; see Safety's notes.
process.env.DATA_DIR = testDataDir("ft-v1-security-pw-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.RESEND_API_KEY;
delete process.env.VERCEL_ENV;

const PASSWORD = "[REDACTED:secret-value]";
const NEXT = "quiet-harbour-lantern-91";

let n = 0;
async function person({ verified = true, terms = true } = {}) {
  const { q, now } = await import("../src/lib/db");
  const { hashPassword } = await import("../src/lib/password-hash");
  const { issueAppSession } = await import("../src/lib/app-auth");
  const { hashToken } = await import("../src/lib/token-hash");
  n++;
  const email = `apppw${n}@example.test`;
  const id = Number((await q.get<{ id: number }>(
    "INSERT INTO users (email, password_hash, name, handle, plan, kind, tz, created_at, email_verified_at) VALUES (?, ?, ?, ?, 'pro', 'dj', 'UTC', ?, ?) RETURNING id",
    email, await hashPassword(PASSWORD), `Pw ${n}`, `apppw${n}`, now(), verified ? now() : null,
  ))!.id);
  const phone = await issueAppSession(id, "Tess's iPhone");
  if (terms) {
    const termsRoute = await import("../src/app/api/v1/terms/route");
    const state = (await call(termsRoute.GET, "/api/v1/terms", phone.accessToken)).json;
    await call(termsRoute.POST, "/api/v1/terms", phone.accessToken, { tick: true, hash: state.hash });
  }
  const web = hashToken(`web-${id}`);
  await q.run("INSERT INTO sessions (token_hash, user_id, expires_at, created_at, device, last_seen_at) VALUES (?,?,?,?,?,?)", web, id, now() + 86_400_000, now(), "Chrome on macOS", now());
  const live = async (hash: string) => !!(await q.get("SELECT 1 FROM sessions WHERE token_hash = ?", hash));
  const mail = async () =>
    (await q.all<{ subject: string; to: string; body: string }>("SELECT subject, to_email AS to, body FROM outbox WHERE user_id = ? AND subject NOT LIKE '%Terms%' ORDER BY id", id)).map((r) => ({ subject: r.subject, to: r.to, body: r.body }));
  const log = async () => (await q.all<{ action: string }>("SELECT action FROM account_log WHERE user_id = ? ORDER BY id", id)).map((r) => r.action);
  const hash = async () => (await q.get<{ h: string }>("SELECT password_hash AS h FROM users WHERE id = ?", id))!.h;
  return { id, email, phone, web, live, mail, log, hash };
}

const call = async (handler: (r: Request, ctx: never) => Promise<Response>, route: string, token: string | null, data?: Record<string, unknown>) => {
  const res = (await inRequest(new Map(), "203.0.113.81", () =>
    handler(
      new Request(`http://localhost${route}`, {
        method: data ? "POST" : "GET",
        headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
        body: data ? JSON.stringify(data) : undefined,
      }),
      undefined as never,
    ),
  )).answer as Response;
  return { status: res.status, json: await res.json(), headers: res.headers };
};
const overview = async (token: string | null) => call((await import("../src/app/api/v1/settings/security/route")).GET, "/api/v1/settings/security", token);
const change = async (token: string | null, data: Record<string, unknown>) =>
  call((await import("../src/app/api/v1/settings/security/password/route")).POST, "/api/v1/settings/security/password", token, data);
const sendCode = async (token: string | null, data: Record<string, unknown> = {}) =>
  call((await import("../src/app/api/v1/settings/security/password/code/route")).POST, "/api/v1/settings/security/password/code", token, data);
const setWithCode = async (token: string | null, data: Record<string, unknown>) =>
  call((await import("../src/app/api/v1/settings/security/password/set/route")).POST, "/api/v1/settings/security/password/set", token, data);

/** The code is only ever emailed; tests swap the stored one for a known code (the email is sent after the answer). */
async function knownCode(userId: number, requester: string, code = "123456") {
  const { q } = await import("../src/lib/db");
  const { env } = await import("../src/lib/env");
  const r = crypto.createHash("sha256").update(requester).digest("hex");
  const hash = crypto.createHmac("sha256", env.secret).update(`${userId}:${code}`).digest("hex");
  let set = 0;
  for (let i = 0; i < 50 && !set; i++) {
    set = (await q.run("UPDATE sign_in_codes SET code_hash = ? WHERE user_id = ? AND requester = ?", hash, userId, r)).changes;
    if (!set) await new Promise((res) => setTimeout(res, 20));
  }
  assert.ok(set, "a code was stored");
  return code;
}
/** Where this phone's set-password code lives: the account and the sign-in's first time, which a refresh keeps. */
async function phoneKey(userId: number) {
  const { q } = await import("../src/lib/db");
  const row = await q.get<{ created_at: number }>("SELECT created_at FROM sessions WHERE user_id = ? AND kind = 'app' AND label = ? ORDER BY last_seen_at DESC LIMIT 1", userId, "Tess's iPhone");
  return `set-password:${userId}:${Number(row!.created_at)}`;
}
const waitMail = async (mail: () => Promise<unknown[]>, n: number) => {
  for (let i = 0; i < 50 && (await mail()).length < n; i++) await new Promise((r) => setTimeout(r, 20));
};
const good = { current: PASSWORD, password: NEXT, confirm: NEXT };

test("signed out, an expired access token, a revoked session and Terms not ticked: refused, nothing changes or is sent", async () => {
  const { q } = await import("../src/lib/db");
  const a = await person();
  const before = await a.hash();
  for (const r of [(t: string | null) => change(t, good), (t: string | null) => sendCode(t), (t: string | null) => setWithCode(t, { code: "123456", password: NEXT, confirm: NEXT })]) assert.equal((await r(null)).status, 401);
  mock.timers.enable({ apis: ["Date"], now: Date.now() + 16 * 60_000 });
  try {
    assert.equal((await change(a.phone.accessToken, good)).status, 401);
    assert.equal((await sendCode(a.phone.accessToken)).status, 401);
  } finally {
    mock.timers.reset();
  }
  const b = await person();
  await q.run("DELETE FROM sessions WHERE user_id = ? AND kind = 'app'", b.id);
  assert.equal((await change(b.phone.accessToken, good)).status, 401);
  assert.equal((await sendCode(b.phone.accessToken)).status, 401);
  const c = await person({ terms: false });
  assert.equal((await change(c.phone.accessToken, good)).status, 403);
  assert.equal(await a.hash(), before);
  assert.ok(await a.live(a.web));
  assert.deepEqual(await a.mail(), []);
  assert.deepEqual(await c.mail(), []);
});

test("change password: the website's checks, one answer for a wrong password, nothing changes until all pass", async () => {
  const a = await person();
  const before = await a.hash();
  const wrong = await change(a.phone.accessToken, { ...good, current: "not-the-password-1" });
  assert.equal(wrong.status, 403);
  assert.equal(wrong.json.error, "That password or code isn't right.");
  assert.equal((await change(a.phone.accessToken, { ...good, password: PASSWORD, confirm: PASSWORD })).json.error, "Pick a password you haven't used here.");
  assert.equal((await change(a.phone.accessToken, { ...good, password: "short", confirm: "short" })).status, 400);
  assert.equal((await change(a.phone.accessToken, { ...good, confirm: "something-else-entirely-7" })).json.error, "The two new passwords don't match.");
  assert.equal(await a.hash(), before);
  assert.ok(await a.live(a.web), "nothing was signed out");
  assert.equal((await overview(a.phone.accessToken)).status, 200, "this phone still works");
  assert.deepEqual(await a.mail(), []);
});

test("change password: every other device is signed out, this phone's old tokens stop and the new ones work", async () => {
  const { issueAppSession, refreshAppSession } = await import("../src/lib/app-auth");
  const { verifyPassword } = await import("../src/lib/auth");
  const a = await person();
  const tablet = await issueAppSession(a.id, "Tess's iPad");
  const b = await person();
  const bHash = await b.hash();
  const ok = await change(a.phone.accessToken, good);
  assert.equal(ok.status, 200);
  assert.deepEqual(Object.keys(ok.json).sort(), ["accessToken", "expiresIn", "ok", "refreshToken"]);
  assert.equal(ok.headers.get("cache-control")?.includes("no-store"), true);
  assert.equal(await verifyPassword(NEXT, await a.hash()), true);
  assert.equal(await a.live(a.web), false, "the browser was signed out");
  assert.equal((await overview(tablet.accessToken)).status, 401, "the other phone was signed out");
  assert.equal((await overview(a.phone.accessToken)).status, 401, "this phone's old access token stopped");
  const stale = await refreshAppSession(a.phone.refreshToken);
  assert.ok(!stale || !("accessToken" in stale), "and its old refresh token");
  assert.equal((await overview(ok.json.accessToken)).status, 200, "the new tokens work");
  const fresh = await refreshAppSession(ok.json.refreshToken);
  assert.ok(fresh && "accessToken" in fresh);
  assert.equal((await change(a.phone.accessToken, good)).status, 401, "a second tap with the old token changes nothing");
  assert.ok((await a.log()).includes("password_changed"));
  assert.deepEqual((await a.mail()).map((m) => m.subject), ["Your FloorTest password was changed"]);
  // Someone else's account is untouched.
  assert.equal(await b.hash(), bHash);
  assert.ok(await b.live(b.web));
});

test("change password is all or nothing: if its last step fails, the old password and this phone's tokens still work", async () => {
  const { q } = await import("../src/lib/db");
  const { refreshAppSession } = await import("../src/lib/app-auth");
  const a = await person();
  const before = await a.hash();
  // The very last step can't be written: a pending email change is there, and may not be cleared.
  await q.run("UPDATE users SET pending_email = 'new@example.test', pending_email_token = 'waiting', pending_email_at = 1 WHERE id = ?", a.id);
  await q.run("ALTER TABLE users ADD CONSTRAINT still_pending CHECK (pending_email_token IS NOT NULL) NOT VALID");
  try {
    await assert.rejects(change(a.phone.accessToken, { current: PASSWORD, password: NEXT, confirm: NEXT }));
  } finally {
    await q.run("ALTER TABLE users DROP CONSTRAINT still_pending");
  }
  assert.equal(await a.hash(), before);
  assert.ok(await a.live(a.web), "nothing else ended");
  assert.equal((await overview(a.phone.accessToken)).status, 200);
  assert.deepEqual(await a.mail(), []);
  assert.ok(await refreshAppSession(a.phone.refreshToken), "and it can still renew");
});

test("change password: wrong tries on the website count in the same step-up limit as the app's", async () => {
  const { stepUp } = await import("../src/lib/step-up");
  const a = await person();
  const before = await a.hash();
  for (let i = 0; i < 10; i++) assert.ok(await stepUp(a.id, `wrong-${i}-password`, ""));
  const blocked = await change(a.phone.accessToken, good);
  assert.equal(blocked.status, 429, "held by the shared step-up limit, not the app's own password-change limit");
  assert.equal(blocked.headers.get("retry-after"), "3600");
  assert.equal(await a.hash(), before, "unchanged");
  assert.ok(await a.live(a.web));
});

test("change password: a new password longer than sign-in reads is refused, not cut short", async () => {
  const a = await person();
  const before = await a.hash();
  const long = "a-long-passphrase-".repeat(12);
  const r = await change(a.phone.accessToken, { ...good, password: long, confirm: long });
  assert.equal(r.status, 400);
  assert.equal(await a.hash(), before);
});

test("set a password: the code goes only to the account's own confirmed address, limited, never a false 'sent'", async () => {
  const { q, now } = await import("../src/lib/db");
  const a = await person();
  // A stranger asking the public form for this address three times doesn't stop the account holder's own request.
  for (let i = 0; i < 3; i++) await q.run("INSERT INTO rate_events (bucket, key, created_at) VALUES ('reset_email', ?, ?)", a.email, now());
  const first = await sendCode(a.phone.accessToken, { email: "someone-else@example.test" });
  assert.equal(first.status, 200);
  assert.deepEqual(first.json, { ok: true });
  await waitMail(a.mail, 1);
  const sent = await a.mail();
  assert.equal(sent.length, 1);
  assert.match(sent[0].subject, /is your FloorTest code to set a password$/);
  assert.equal(sent[0].to, a.email, "sent to the account's own address only");
  assert.ok(!/\b\d{6}\b/.test(sent[0].subject + sent[0].body), "the stored copy keeps no usable code");
  // A live code isn't replaced and its tries aren't reset.
  assert.deepEqual((await sendCode(a.phone.accessToken)).json, { ok: true });
  assert.deepEqual((await sendCode(a.phone.accessToken)).json, { ok: true });
  await new Promise((r) => setTimeout(r, 400));
  assert.equal((await a.mail()).length, 1);
  const held = await sendCode(a.phone.accessToken);
  assert.equal(held.status, 429, "told to wait, not told it was sent");
  assert.equal(held.headers.get("retry-after"), "3600");
  assert.equal(held.json.error, "Too many codes. Try again in an hour.");
  // The address's own ceiling, shared with the website's form, holds too.
  const b = await person();
  for (let i = 0; i < 10; i++) await q.run("INSERT INTO rate_events (bucket, key, created_at) VALUES ('reset_email', ?, ?)", b.email, now());
  assert.equal((await sendCode(b.phone.accessToken)).status, 429);
  // Not confirmed yet: the same answer, nothing sent, and the limit still counts.
  const u = await person({ verified: false });
  assert.equal((await overview(u.phone.accessToken)).json.emailVerified, false, "so the app can say to confirm the email first");
  assert.equal((await overview(a.phone.accessToken)).json.emailVerified, true);
  for (let i = 0; i < 3; i++) assert.deepEqual((await sendCode(u.phone.accessToken)).json, { ok: true });
  assert.equal((await sendCode(u.phone.accessToken)).status, 429);
  await new Promise((r) => setTimeout(r, 400));
  assert.deepEqual(await u.mail(), []);
  assert.equal(await q.get("SELECT 1 FROM sign_in_codes WHERE user_id = ?", u.id), undefined);
});

test("set a password: the right code on this phone sets it once, signs out everywhere else and survives a token refresh", async () => {
  const { issueAppSession, refreshAppSession } = await import("../src/lib/app-auth");
  const { verifyPassword } = await import("../src/lib/auth");
  const { q } = await import("../src/lib/db");
  const a = await person();
  const tablet = await issueAppSession(a.id, "Tess's iPad");
  const b = await person();
  const bHash = await b.hash();
  await sendCode(a.phone.accessToken);
  const code = await knownCode(a.id, await phoneKey(a.id));
  // The phone refreshes its tokens while the person reads the email: the code still works.
  const refreshed = await refreshAppSession(a.phone.refreshToken);
  assert.ok(refreshed && "accessToken" in refreshed);
  // Another device on the same account can't use it.
  assert.equal((await setWithCode(tablet.accessToken, { code, password: NEXT, confirm: NEXT })).status, 403);
  // A weak password is refused before the code is tried, so the code is kept.
  assert.equal((await setWithCode(refreshed.accessToken, { code, password: "short", confirm: "short" })).status, 400);
  const ok = await setWithCode(refreshed.accessToken, { code, password: NEXT, confirm: NEXT });
  assert.equal(ok.status, 200);
  assert.deepEqual(Object.keys(ok.json).sort(), ["accessToken", "expiresIn", "ok", "refreshToken"]);
  assert.equal(ok.headers.get("cache-control")?.includes("no-store"), true);
  assert.equal(await verifyPassword(NEXT, await a.hash()), true);
  assert.equal(await a.live(a.web), false, "the browser was signed out");
  assert.equal((await overview(tablet.accessToken)).status, 401, "the other phone was signed out");
  assert.equal((await overview(refreshed.accessToken)).status, 401, "this phone's old access token stopped");
  assert.equal((await overview(ok.json.accessToken)).status, 200, "the new tokens work");
  assert.equal(await q.get("SELECT 1 FROM password_resets WHERE user_id = ? AND used_at IS NULL", a.id), undefined, "reset links end too");
  assert.ok((await a.log()).includes("password_reset"));
  await waitMail(a.mail, 2);
  assert.ok((await a.mail()).some((m) => m.subject === "Your FloorTest password was changed"));
  // Once only.
  assert.equal((await setWithCode(ok.json.accessToken, { code, password: "another-river-stone-63", confirm: "another-river-stone-63" })).status, 403);
  assert.equal(await b.hash(), bHash, "someone else's account is untouched");
});

test("set a password: wrong, expired and sign-in codes are refused with one answer; guesses are capped", async () => {
  const { storeSignInCode, spendSignInCode } = await import("../src/lib/sign-in-code");
  const a = await person();
  const before = await a.hash();
  await sendCode(a.phone.accessToken);
  const code = await knownCode(a.id, await phoneKey(a.id));
  const wrong = await setWithCode(a.phone.accessToken, { code: "000000", password: NEXT, confirm: NEXT });
  assert.equal(wrong.status, 403);
  assert.equal(wrong.json.error, "That code didn't work. Check it, or send a new one.");
  // Expired after 10 minutes, on the same sign-in (refreshed under the later clock, so only the code's age differs).
  mock.timers.enable({ apis: ["Date"], now: Date.now() + 11 * 60_000 });
  try {
    const later = await (await import("../src/lib/app-auth")).refreshAppSession(a.phone.refreshToken);
    assert.ok(later && "accessToken" in later);
    assert.equal((await setWithCode(later.accessToken, { code, password: NEXT, confirm: NEXT })).status, 403);
  } finally {
    mock.timers.reset();
  }
  assert.equal(await a.hash(), before);
  // The two code stores never mix: a refused try in one leaves the other's code whole and still usable.
  const { q } = await import("../src/lib/db");
  const tries = async (userId: number) => (await q.all<{ attempts: number }>("SELECT attempts FROM sign_in_codes WHERE user_id = ?", userId)).map((r) => Number(r.attempts));
  const b = await person();
  const signInKey = "app-login:" + "d".repeat(32);
  const signIn = await storeSignInCode(b.id, signInKey);
  assert.ok(signIn);
  assert.equal((await setWithCode(b.phone.accessToken, { code: signIn, password: NEXT, confirm: NEXT })).status, 403, "a sign-in code can't set a password");
  assert.deepEqual(await tries(b.id), [0], "and the sign-in code's tries are untouched");
  await sendCode(b.phone.accessToken);
  const setCode = await knownCode(b.id, await phoneKey(b.id), "654321");
  assert.equal(await spendSignInCode(b.id, signInKey, setCode), false, "a set-password code can't sign in");
  assert.equal(await spendSignInCode(b.id, signInKey, signIn), true, "the sign-in code still signs in");
  assert.equal((await setWithCode(b.phone.accessToken, { code: setCode, password: NEXT, confirm: NEXT })).status, 200, "the set-password code still sets it");
  // Five wrong tries end a code: four get the one answer, the fifth and every try after (even the right code) say so.
  const d = await person();
  await sendCode(d.phone.accessToken);
  const dCode = await knownCode(d.id, await phoneKey(d.id), "246810");
  const tryD = (code: string) => setWithCode(d.phone.accessToken, { code, password: NEXT, confirm: NEXT });
  // A wrong-length typo is refused without using a try (else the 4th wrong code below would already be the 5th try).
  assert.equal((await tryD("12345")).json.error, "That code didn't work. Check it, or send a new one.");
  for (let i = 0; i < 4; i++) {
    const r = await tryD(String(300000 + i));
    assert.equal(r.status, 403);
    assert.equal(r.json.error, "That code didn't work. Check it, or send a new one.");
  }
  const fifth = await tryD("300009");
  assert.equal(fifth.status, 403, "the same status, only the words differ");
  assert.equal(fifth.json.error, "Too many tries. Ask for a new code.");
  assert.equal((await tryD(dCode)).json.error, "Too many tries. Ask for a new code.", "a right code after the limit doesn't tell");
  // A new code after asking again works.
  await sendCode(d.phone.accessToken);
  // The new code replaces the spent one after the answer: wait for it before swapping in a known code.
  for (let i = 0; i < 50 && Number((await q.get<{ attempts: number }>("SELECT attempts FROM sign_in_codes WHERE user_id = ?", d.id))?.attempts) !== 0; i++) await new Promise((r) => setTimeout(r, 20));
  assert.equal(Number((await q.get<{ attempts: number }>("SELECT attempts FROM sign_in_codes WHERE user_id = ?", d.id))?.attempts), 0, "the new code replaced the spent one");
  const dNew = await knownCode(d.id, await phoneKey(d.id), "975310");
  assert.equal((await tryD(dNew)).status, 200);
  // Sign-in keeps its single answer: five wrong tries there are still a plain false.
  const s2 = await person();
  const sKey = "app-login:" + "e".repeat(32);
  const sCode = await storeSignInCode(s2.id, sKey);
  assert.ok(sCode);
  for (let i = 0; i < 5; i++) assert.equal(await spendSignInCode(s2.id, sKey, String(400000 + i)), false);
  assert.equal(await spendSignInCode(s2.id, sKey, sCode), false);
  // Two taps at once with the right code: exactly one sets the password.
  const e = await person();
  await sendCode(e.phone.accessToken);
  const eCode = await knownCode(e.id, await phoneKey(e.id), "135790");
  const both = await Promise.all([0, 1].map(() => setWithCode(e.phone.accessToken, { code: eCode, password: NEXT, confirm: NEXT })));
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 403]);
  // Ten wrong guesses an hour, across codes, then it waits.
  const c = await person();
  for (let i = 0; i < 10; i++) await setWithCode(c.phone.accessToken, { code: String(100000 + i), password: NEXT, confirm: NEXT });
  const capped = await setWithCode(c.phone.accessToken, { code: "123456", password: NEXT, confirm: NEXT });
  assert.equal(capped.status, 429);
  assert.equal(capped.headers.get("retry-after"), "3600");
  assert.equal(capped.json.error, "Too many tries. Try again in an hour.");
});
