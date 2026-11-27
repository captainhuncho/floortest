import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import { testDataDir } from "./test-db";
import { inRequest } from "./request-scope";

// In-app invite sign-up (board #179, owner "invite sign-up: 1"): GET /api/v1/auth/signup says whether sign-up is open,
// POST /api/v1/auth/invite/check asks the website's invite rules before the form, and POST /api/v1/auth/signup takes
// the invite. Same caps, wrong-invite count and lockout as the website; no tokens until the emailed code on this install.
process.env.DATA_DIR = testDataDir("ft-v1-invite-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.RESEND_API_KEY;
delete process.env.VERCEL_ENV;
delete process.env.TURNSTILE_SECRET_KEY;

const PASSWORD = "Quiet-river-orchid-7!";
const INVITE_ONLY = "FloorTest is invite-only during the beta. Use the sign-up link in your invite email, with the email it went to.";
const LOCKED = "Too many tries. Wait an hour, then use the sign-up link in your invite email.";
let n = 0;
let ipN = 0;
const freshIp = () => `203.0.113.${++ipN}`;
const device = () => crypto.randomBytes(24).toString("base64url");
const freshEmail = () => `invitee${++n}@example.test`;
const db = async () => (await import("../src/lib/db")).q;

async function call(route: string, init: { body?: string | Record<string, unknown>; method?: string }, ip = freshIp()) {
  const mod = await import(`../src/app/api/v1/auth/${route}/route`);
  const method = init.method ?? "POST";
  const body = method === "GET" ? undefined : typeof init.body === "string" ? init.body : JSON.stringify(init.body ?? {});
  const res = (await inRequest(new Map(), ip, () => mod[method](new Request(`http://localhost/api/v1/auth/${route}`, { method, headers: { "content-type": "application/json" }, body })))).answer as Response;
  return { status: res.status, json: await res.json(), headers: res.headers };
}
const check = (body: Record<string, unknown>, ip?: string) => call("invite/check", { body }, ip);
const signup = (body: Record<string, unknown>, ip?: string) => call("signup", { body }, ip);

async function setOpen(on: boolean) {
  const q = await db();
  await q.run("INSERT INTO switches (key, on_, updated_at) VALUES ('open_signup', ?, ?) ON CONFLICT (key) DO UPDATE SET on_ = excluded.on_", on ? 1 : 0, Date.now());
  await q.run("DELETE FROM rate_events WHERE bucket IN ('app_code_all', 'app_signup_all')");
}
async function invite(email: string) {
  const { addPersonalInvite } = await import("../src/lib/invites");
  return (await addPersonalInvite(email, "")).code;
}
const form = (email: string, code: string, over: Record<string, unknown> = {}) => ({
  firstName: "Invited",
  lastName: `Person${n}`,
  email,
  handle: `invited${n}x${ipN}`,
  password: PASSWORD,
  agree: true,
  deviceId: device(),
  invite: code,
  ...over,
});
const fails = async (bucket: string, key: string) =>
  Number((await (await db()).get<{ n: number }>("SELECT COUNT(*) AS n FROM rate_events WHERE bucket = ? AND key = ?", bucket, key))!.n);
const userBy = async (email: string) => (await db()).get<{ id: number; email_verified_at: number | null; invite_code: string | null }>("SELECT id, email_verified_at, invite_code FROM users WHERE email = ?", email);

test("GET says open or closed, the same for everyone, and closed when the switch can't be read", async () => {
  await setOpen(true);
  let r = await call("signup", { method: "GET" });
  assert.deepEqual(r.json, { open: true });
  assert.equal(r.headers.get("cache-control"), "no-store");
  await setOpen(false);
  r = await call("signup", { method: "GET" });
  assert.deepEqual(r.json, { open: false });
  const src = fs.readFileSync("src/app/api/v1/auth/signup/route.ts", "utf8");
  assert.match(src.slice(src.indexOf("export async function GET")), /switchOn\("open_signup"\)\.catch\(\(\) => false\)/, "a failed read says closed");
});

test("a live personal invite for that email checks ok and changes nothing", async () => {
  await setOpen(false);
  const email = freshEmail();
  const code = await invite(email);
  const q = await db();
  const before = await q.get("SELECT used_at, revoked_at FROM invites WHERE email = ?", email);
  const r = await check({ invite: code, email: email.toUpperCase(), deviceId: device() });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { ok: true });
  assert.deepEqual(await q.get("SELECT used_at, revoked_at FROM invites WHERE email = ?", email), before, "the invite isn't used");
  assert.equal(await userBy(email), undefined, "no account made");
  assert.equal(await fails("invite_fail_email", email), 0);
});

test("a wrong code, another email, a used and a revoked invite all get the same words, each counted", async () => {
  await setOpen(false);
  const q = await db();
  const email = freshEmail();
  const code = await invite(email);
  const used = freshEmail();
  const usedCode = await invite(used);
  await signup(form(used, usedCode));
  const revoked = freshEmail();
  const revokedCode = await invite(revoked);
  await q.run("UPDATE invites SET revoked_at = ? WHERE lower(email) = ?", Date.now(), revoked);
  const hasAccount = freshEmail();
  await q.run("INSERT INTO users (email, password_hash, name, handle, plan, tz, created_at) VALUES (?, 'h', 'Has', ?, 'free', 'UTC', ?)", hasAccount, `has${n}`, Date.now());
  const cases = [
    { invite: "FLOOR-NOTAREALCODE000000", email },
    { invite: code, email: freshEmail() },
    { invite: usedCode, email: used },
    { invite: revokedCode, email: revoked },
    { invite: "FLOOR-NOTAREALCODE000000", email: hasAccount },
    { invite: "", email },
  ];
  for (const c of cases) {
    const before = await fails("invite_fail_email", c.email);
    const r = await check({ ...c, deviceId: device() });
    assert.equal(r.status, 400, JSON.stringify(c));
    assert.deepEqual(r.json, { error: INVITE_ONLY });
    assert.equal(await fails("invite_fail_email", c.email), before + 1, "counted like the website");
  }
});

test("the lockout stops both the check and sign-up, with the website's words", async () => {
  await setOpen(false);
  const email = freshEmail();
  const code = await invite(email);
  // The app's own per-email cap is lower, so the lockout is reached from wrong tries on the website (shared count).
  const q = await db();
  for (let i = 0; i < 5; i++) await q.run("INSERT INTO rate_events (bucket, key, created_at) VALUES ('invite_fail_email', ?, ?)", email, Date.now());
  const r = await check({ invite: code, email, deviceId: device() });
  assert.equal(r.status, 429);
  assert.deepEqual(r.json, { error: LOCKED }, "even the right code waits the hour");
  const s = await signup(form(email, code));
  assert.equal(s.status, 400);
  assert.deepEqual(s.json, { error: LOCKED });
  assert.equal(await userBy(email), undefined);
});

test("check shares the app sign-up caps, so checking first never adds tries", async () => {
  await setOpen(false);
  const { APP_SIGNUP_CAPS } = await import("../src/app/api/v1/auth/signup/route");
  const ip = freshIp();
  for (let i = 0; i < APP_SIGNUP_CAPS.ipDay; i++) await check({ invite: "x", email: freshEmail(), deviceId: device() }, ip);
  const r = await check({ invite: "x", email: freshEmail(), deviceId: device() }, ip);
  assert.equal(r.status, 429);
  const s = await signup(form(freshEmail(), "x"), ip);
  assert.equal(s.status, 429, "sign-up from that connection is capped too");
});

test("with sign-up open the check says ok without looking anything up or counting", async () => {
  await setOpen(true);
  const email = freshEmail();
  const r = await check({ invite: "anything", email, deviceId: device() });
  assert.deepEqual(r.json, { ok: true });
  assert.equal(await fails("invite_fail_email", email), 0);
  await setOpen(false);
});

test("bad bodies: not an object, no install id, too big", async () => {
  for (const body of ["[]", "{nope", '"x"']) assert.deepEqual((await call("invite/check", { body })).json, { error: "Update the app to sign up." });
  assert.equal((await check({ invite: "x", email: freshEmail() })).status, 400, "no install id");
  const before = await fails("app_signup_email", "");
  assert.deepEqual((await check({ invite: "x", email: "", deviceId: device() })).json, { error: INVITE_ONLY }, "no email");
  assert.equal(await fails("app_signup_email", ""), before, "no cap spent on an empty email");
  assert.equal(await fails("invite_fail_email", ""), 0);
  const big = JSON.stringify({ invite: "x".repeat(3000), email: freshEmail(), deviceId: device() });
  assert.equal((await call("invite/check", { body: big })).status, 413);
});

test("sign-up with the invite makes a confirmed account but gives no tokens; only the emailed code on this install does", async () => {
  await setOpen(false);
  const email = freshEmail();
  const code = await invite(email);
  const f = form(email, code);
  const r = await signup(f);
  assert.equal(r.status, 202);
  assert.deepEqual(r.json, { verify: true, message: "Check your email for a 6-digit code to finish signing up." });
  assert.ok(!("accessToken" in r.json) && !("refreshToken" in r.json));
  const u = (await userBy(email))!;
  assert.ok(u.email_verified_at, "the invite confirms the email, as on the website");
  assert.ok(u.invite_code, "the invite id is recorded");
  const again = await signup(form(freshEmail(), code));
  assert.deepEqual(again.json, { error: INVITE_ONLY }, "single use: another email can't reuse it");
});

test("closed sign-up with no invite answers before anything is counted", async () => {
  await setOpen(false);
  const email = freshEmail();
  const r = await signup(form(email, ""));
  assert.deepEqual(r.json, { error: INVITE_ONLY });
  assert.equal(await fails("invite_fail_email", email), 0);
});

test("a team invite link isn't read in the app: invite-only words, no masked address", async () => {
  await setOpen(false);
  const q = await db();
  const owner = (await q.get<{ id: number }>("INSERT INTO users (email, password_hash, name, handle, plan, tz, created_at) VALUES (?, 'h', 'Desk', ?, 'pro', 'UTC', ?) RETURNING id", freshEmail(), `desk${n}`, Date.now()))!.id;
  const secret = crypto.randomBytes(24).toString("base64url");
  const invited = freshEmail();
  await q.run(
    "INSERT INTO account_invites (account_id, email, role, token_hash, created_at, expires_at) VALUES (?, ?, 'member', ?, ?, ?)",
    owner, invited, crypto.createHash("sha256").update(secret).digest("hex"), Date.now(), Date.now() + 86_400_000,
  );
  for (const email of [invited, freshEmail()]) {
    const c = await check({ invite: secret, email, deviceId: device() });
    assert.deepEqual(c.json, { error: INVITE_ONLY });
    const s = await signup(form(email, secret));
    assert.deepEqual(s.json, { error: INVITE_ONLY }, "no 'This invite went to …' hint");
    assert.equal(await userBy(email), undefined);
  }
  const src = fs.readFileSync("src/app/api/v1/auth/signup/route.ts", "utf8") + fs.readFileSync("src/app/api/v1/auth/invite/check/route.ts", "utf8");
  assert.doesNotMatch(src, /set\("team"|set\("google"|emailProven/);
});

test("the invite never reaches a log line", () => {
  const src = fs.readFileSync("src/app/api/v1/auth/invite/check/route.ts", "utf8");
  assert.doesNotMatch(src, /console\.|logAdmin|recordIncident/);
});
