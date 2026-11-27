import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { testDataDir } from "./test-db";
import { form, inRequest, type Jar } from "./request-scope";

// App sign-in with an emailed code (board #150): the website's /login/code rules through /api/v1/auth/code, the same
// answer whether or not the email has an account, and the authenticator step still applies.
process.env.DATA_DIR = testDataDir("ft-v1-login-code-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.RESEND_API_KEY;
delete process.env.VERCEL_ENV;
delete process.env.TURNSTILE_SECRET_KEY;
delete process.env.TURNSTILE_SITE_KEY;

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

async function user({ verified = true } = {}) {
  const { q, now } = await import("../src/lib/db");
  n++;
  const email = `codein${n}@example.test`;
  const id = Number(
    (await q.get<{ id: number }>(
      "INSERT INTO users (email, password_hash, name, handle, plan, kind, tz, created_at, email_verified_at) VALUES (?, 'h', ?, ?, 'free', 'dj', 'UTC', ?, ?) RETURNING id",
      email,
      `Code ${n}`,
      `codein${n}`,
      now(),
      verified ? now() : null,
    ))!.id,
  );
  return { id, email };
}

/** The emailed code is stored after the answer; set it to one the test knows, for this install's sign-in codes. */
async function knownCode(userId: number, deviceId: string, code = "123456", prefix = "app-login:") {
  const { q } = await import("../src/lib/db");
  const { env } = await import("../src/lib/env");
  const requester = crypto.createHash("sha256").update(`${prefix}${deviceId}`).digest("hex");
  const hash = crypto.createHmac("sha256", env.secret).update(`${userId}:${code}`).digest("hex");
  let set = 0;
  for (let i = 0; i < 50 && !set; i++) {
    set = (await q.run("UPDATE sign_in_codes SET code_hash = ? WHERE user_id = ? AND requester = ?", hash, userId, requester)).changes;
    if (!set) await new Promise((r) => setTimeout(r, 20));
  }
  assert.ok(set, "a code was stored for this install");
  return code;
}

/** Asks for a code and returns what step 2 needs. */
async function asked(email: string, deviceId = device()) {
  const r = await post("code", { email, deviceId });
  assert.equal(r.status, 200);
  return { deviceId, pass: r.json.pass as string };
}

async function totpOn(userId: number) {
  const { q, now } = await import("../src/lib/db");
  const { env } = await import("../src/lib/env");
  const { newTotpSecret, sealSecret, totpCode } = await import("../src/lib/totp");
  const secret = newTotpSecret();
  await q.run("UPDATE users SET totp_secret = ?, totp_enabled_at = ? WHERE id = ?", sealSecret(secret, env.secret), now(), userId);
  return () => totpCode(secret, Math.floor(Date.now() / 30_000));
}

test("asking answers the same for an account and for an unknown email; only the account gets a code", async () => {
  const { q } = await import("../src/lib/db");
  const u = await user();
  const known = await post("code", { email: u.email, deviceId: device() });
  const unknown = await post("code", { email: `nobody${Date.now()}@example.test`, deviceId: device() });
  assert.equal(known.status, 200);
  assert.equal(unknown.status, 200);
  assert.deepEqual(Object.keys(known.json).sort(), Object.keys(unknown.json).sort());
  assert.match(known.json.pass, /^\d{13}\./);
  await new Promise((r) => setTimeout(r, 100));
  assert.ok(await q.get("SELECT 1 FROM sign_in_codes WHERE user_id = ?", u.id), "the account has a code");
});

test("a deleted account inside its 14 days gets the same answer in the app, but no code and no email", async () => {
  const { q, now } = await import("../src/lib/db");
  const u = await user();
  await q.run("UPDATE users SET deletion_requested_at = ?, suspended_at = ? WHERE id = ?", now(), now(), u.id);
  const deleted = await post("code", { email: u.email, deviceId: device() });
  const unknown = await post("code", { email: `nobody${Date.now()}@example.test`, deviceId: device() });
  assert.equal(deleted.status, 200);
  assert.deepEqual(Object.keys(deleted.json).sort(), Object.keys(unknown.json).sort(), "nothing tells the two apart");
  await new Promise((r) => setTimeout(r, 200));
  assert.ok(!(await q.get("SELECT 1 FROM sign_in_codes WHERE user_id = ?", u.id)), "no code stored");
  assert.ok(!(await q.get("SELECT 1 FROM outbox WHERE to_email = ? AND subject LIKE '%sign-in code%'", u.email)), "no email");
});

test("the right code on the same install signs in, once", async () => {
  const u = await user();
  const { deviceId, pass } = await asked(u.email);
  const code = await knownCode(u.id, deviceId);
  const ok = await post("code/verify", { email: u.email, deviceId, pass, code });
  assert.equal(ok.status, 200);
  assert.ok(ok.json.accessToken && ok.json.refreshToken, "tokens");
  const again = await post("code/verify", { email: u.email, deviceId, pass, code });
  assert.equal(again.status, 401, "a code works once");
  assert.equal(again.json.accessToken, undefined);
});

test("another install, a made-up pass or another email's pass gets nothing", async () => {
  const u = await user();
  const other = await user();
  const { deviceId, pass } = await asked(u.email);
  const code = await knownCode(u.id, deviceId);
  const otherPass = (await asked(other.email, deviceId)).pass;
  for (const tryIt of [
    { email: u.email, deviceId: device(), pass, code },
    { email: u.email, deviceId, pass: `${Date.now()}.forged`, code },
    { email: u.email, deviceId, pass: otherPass, code },
    { email: u.email, deviceId, code },
  ]) {
    const r = await post("code/verify", tryIt);
    assert.equal(r.status, 401);
    assert.equal(r.json.accessToken, undefined);
  }
  // The real one still works: refused tries above never reached the code.
  assert.equal((await post("code/verify", { email: u.email, deviceId, pass, code })).status, 200);
});

test("five wrong codes use up the request: the right one is refused after", async () => {
  const u = await user();
  const { deviceId, pass } = await asked(u.email);
  const code = await knownCode(u.id, deviceId);
  for (let i = 0; i < 5; i++) assert.equal((await post("code/verify", { email: u.email, deviceId, pass, code: "000000" })).status, 401);
  const late = await post("code/verify", { email: u.email, deviceId, pass, code });
  assert.equal(late.status, 401);
  assert.equal(late.json.accessToken, undefined);
});

test("an app sign-in code can't be spent on the email-confirmation route", async () => {
  const u = await user();
  const { deviceId } = await asked(u.email);
  const code = await knownCode(u.id, deviceId);
  const r = await post("verify", { email: u.email, deviceId, code });
  assert.equal(r.status, 401);
  assert.equal(r.json.accessToken, undefined);
});

test("with two-step on, the code alone gives no tokens: a single-use ticket and the authenticator code do", async () => {
  const u = await user();
  const totp = await totpOn(u.id);
  const { deviceId, pass } = await asked(u.email);
  const code = await knownCode(u.id, deviceId);
  const first = await post("code/verify", { email: u.email, deviceId, pass, code });
  assert.equal(first.status, 401);
  assert.equal(first.json.needsCode, true);
  assert.equal(first.json.accessToken, undefined, "no tokens before the authenticator");
  const ticket = first.json.ticket as string;
  assert.ok(ticket);
  const wrong = await post("code/verify", { ticket, code: "000000" });
  assert.equal(wrong.status, 401);
  assert.equal(wrong.json.accessToken, undefined);
  const right = await post("code/verify", { ticket, code: totp() });
  assert.equal(right.status, 200);
  assert.ok(right.json.accessToken);
  const reuse = await post("code/verify", { ticket, code: totp() });
  assert.equal(reuse.status, 401, "the ticket works once");
  assert.equal((await post("code/verify", { ticket: "made-up", code: totp() })).status, 401);
});

test("a suspended account gets 403 and no tokens, also when suspended after the ticket", async () => {
  const { q, now } = await import("../src/lib/db");
  const u = await user();
  const { deviceId, pass } = await asked(u.email);
  const code = await knownCode(u.id, deviceId);
  await q.run("UPDATE users SET suspended_at = ? WHERE id = ?", now(), u.id);
  const r = await post("code/verify", { email: u.email, deviceId, pass, code });
  assert.equal(r.status, 403);
  assert.equal(r.json.accessToken, undefined);

  const v = await user();
  const totp = await totpOn(v.id);
  const a = await asked(v.email);
  const first = await post("code/verify", { email: v.email, deviceId: a.deviceId, pass: a.pass, code: await knownCode(v.id, a.deviceId) });
  assert.equal(first.json.needsCode, true);
  await q.run("UPDATE users SET suspended_at = ? WHERE id = ?", now(), v.id);
  const late = await post("code/verify", { ticket: first.json.ticket, code: totp() });
  assert.equal(late.status, 403);
  assert.equal(late.json.accessToken, undefined);
});

test("the first code on an unconfirmed account confirms it and clears what its creator set up", async () => {
  const { q } = await import("../src/lib/db");
  const u = await user({ verified: false });
  await totpOn(u.id);
  const { deviceId, pass } = await asked(u.email);
  const code = await knownCode(u.id, deviceId);
  const r = await post("code/verify", { email: u.email, deviceId, pass, code });
  assert.equal(r.status, 200, "signed in: the creator's two-step was cleared, so no authenticator step");
  const row = await q.get<{ email_verified_at: number | null; totp_enabled_at: number | null; password_hash: string }>(
    "SELECT email_verified_at, totp_enabled_at, password_hash FROM users WHERE id = ?",
    u.id,
  );
  assert.ok(row!.email_verified_at, "confirmed");
  assert.equal(row!.totp_enabled_at, null, "two-step cleared");
  assert.notEqual(row!.password_hash, "h", "password replaced");
});

test("after a few requests for one email, asking needs the human check", async () => {
  const { q, now } = await import("../src/lib/db");
  const saved = { site: process.env.TURNSTILE_SITE_KEY, secret: process.env.TURNSTILE_SECRET_KEY };
  process.env.TURNSTILE_SITE_KEY = "1x00000000000000000000AA";
  process.env.TURNSTILE_SECRET_KEY = "2x0000000000000000000000000000000AA";
  await q.run("INSERT INTO switches (key, on_, updated_at) VALUES ('bot_check', 1, ?) ON CONFLICT (key) DO UPDATE SET on_ = 1", now());
  try {
    const email = `busy${Date.now()}@example.test`;
    for (let i = 0; i < 3; i++) assert.equal((await post("code", { email, deviceId: device() })).status, 200);
    const r = await post("code", { email, deviceId: device() });
    assert.equal(r.status, 403);
    assert.equal(r.json.needsHuman, true);
    assert.equal(r.json.pass, undefined);
  } finally {
    await q.run("UPDATE switches SET on_ = 0 WHERE key = 'bot_check'");
    if (saved.site === undefined) delete process.env.TURNSTILE_SITE_KEY;
    else process.env.TURNSTILE_SITE_KEY = saved.site;
    if (saved.secret === undefined) delete process.env.TURNSTILE_SECRET_KEY;
    else process.env.TURNSTILE_SECRET_KEY = saved.secret;
  }
});

test("bad input is refused before anything is counted", async () => {
  assert.equal((await post("code", { email: "not-an-email", deviceId: device() })).status, 400);
  assert.equal((await post("code", { email: "a@example.test", deviceId: "short" })).status, 400);
  assert.equal((await post("code/verify", { email: "a@example.test", deviceId: "short", pass: "x", code: "123456" })).status, 401);
});

test("an email-confirmation code can't be spent on the sign-in route", async () => {
  const { storeSignInCode } = await import("../src/lib/sign-in-code");
  const u = await user();
  const { deviceId, pass } = await asked(u.email);
  await knownCode(u.id, deviceId, "123456");
  // The install's confirmation code (stored under its own key) with a different value.
  assert.ok(await storeSignInCode(u.id, `app:${deviceId}`));
  const confirmation = await knownCode(u.id, deviceId, "654321", "app:");
  const r = await post("code/verify", { email: u.email, deviceId, pass, code: confirmation });
  assert.equal(r.status, 401);
  assert.equal(r.json.accessToken, undefined);
});

test("wrong authenticator codes after the emailed code meet the two-step hold, with no tokens", async () => {
  const u = await user();
  await totpOn(u.id);
  const { deviceId, pass } = await asked(u.email);
  const first = await post("code/verify", { email: u.email, deviceId, pass, code: await knownCode(u.id, deviceId) });
  const ticket = first.json.ticket as string;
  let held: { status: number; json: Record<string, unknown> } | null = null;
  for (let i = 0; i < 12 && !held; i++) {
    const r = await post("code/verify", { ticket, code: "000000" });
    assert.equal(r.json.accessToken, undefined);
    if (r.status === 429) held = r;
    else assert.equal(r.status, 401);
  }
  assert.ok(held, "a hold starts");
  assert.ok(Number(held!.json.holdLeft) > 0, "the hold says how long");
  assert.equal(held!.json.needsCode, true);
});

test("the website and the app count wrong codes in the same per-email and per-connection buckets", async () => {
  const { q } = await import("../src/lib/db");
  const { verifyLoginCode, requestLoginCode } = await import("../src/app/(auth)/actions");
  const count = async (bucket: string, key: string) => Number((await q.get<{ n: number }>("SELECT COUNT(*) AS n FROM rate_events WHERE bucket = ? AND key = ?", bucket, key))!.n);
  const u = await user();
  const ip = "203.0.113.150";
  // App: one wrong try.
  const { deviceId, pass } = await asked(u.email);
  await knownCode(u.id, deviceId);
  assert.equal((await post("code/verify", { email: u.email, deviceId, pass, code: "000000" }, ip)).status, 401);
  const afterApp = { email: await count("login_code_guess", u.email), ip: await count("login_code_verify_ip", ip) };
  assert.equal(afterApp.email, 1);
  assert.equal(afterApp.ip, 1);
  // Website: one wrong try from the same connection for the same email.
  const jar = new Map() as Jar;
  await inRequest(jar, ip, () => requestLoginCode(undefined, form({ email: u.email })));
  const out = (await inRequest(jar, ip, () => verifyLoginCode(undefined, form({ code: "000000" })))).answer as { error?: string };
  assert.ok(out?.error, "wrong code refused on the website");
  assert.equal(await count("login_code_guess", u.email), afterApp.email + 1, "same per-email bucket");
  assert.equal(await count("login_code_verify_ip", ip), afterApp.ip + 1, "same per-connection bucket");
});
