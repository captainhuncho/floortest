import { mock, test } from "node:test";
import assert from "node:assert/strict";
import { testDataDir } from "./test-db";
import { inRequest } from "./request-scope";

// The app's Sign-in and security screen, Phase A (board #470): the overview, signing out one device, signing out every
// other device, and the sign-in alerts switch. Matches the website's rules; see Safety's notes.
process.env.DATA_DIR = testDataDir("ft-v1-security-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.RESEND_API_KEY;
delete process.env.VERCEL_ENV;

const PASSWORD = "plum-orbit-lantern-42";

let n = 0;
async function person({ twoStep = null as string | null, terms = true } = {}) {
  const { q, now } = await import("../src/lib/db");
  const { sealSecret } = await import("../src/lib/totp");
  const { hashPassword } = await import("../src/lib/password-hash");
  const { issueAppSession } = await import("../src/lib/app-auth");
  const { hashToken } = await import("../src/lib/token-hash");
  n++;
  const id = Number((await q.get<{ id: number }>(
    "INSERT INTO users (email, password_hash, name, handle, plan, kind, tz, created_at, email_verified_at, totp_secret, totp_enabled_at, signin_alerts) VALUES (?, ?, ?, ?, 'pro', 'dj', 'UTC', ?, ?, ?, ?, 1) RETURNING id",
    `appsec${n}@example.test`, await hashPassword(PASSWORD), `Sec ${n}`, `appsec${n}`, now(), now(),
    twoStep ? sealSecret(twoStep, process.env.APP_SECRET!) : null, twoStep ? now() : null,
  ))!.id);
  const phone = await issueAppSession(id, "Tess's iPhone");
  if (terms) {
    const termsRoute = await import("../src/app/api/v1/terms/route");
    const state = (await call(termsRoute.GET, "/api/v1/terms", phone.accessToken)).json;
    await call(termsRoute.POST, "/api/v1/terms", phone.accessToken, { tick: true, hash: state.hash });
  }
  // A browser signed in too.
  const web = hashToken(`web-${id}`);
  await q.run("INSERT INTO sessions (token_hash, user_id, expires_at, created_at, device, last_seen_at) VALUES (?,?,?,?,?,?)", web, id, now() + 86_400_000, now(), "Chrome on macOS", now());
  const live = async (hash: string) => !!(await q.get("SELECT 1 FROM sessions WHERE token_hash = ?", hash));
  // Security notices only: ticking the Terms in setup emails a copy of them, which isn't what these tests are about.
  const mail = async () => (await q.all<{ subject: string }>("SELECT subject FROM outbox WHERE user_id = ? AND subject NOT LIKE '%Terms%' ORDER BY id", id)).map((r) => r.subject);
  const log = async () => (await q.all<{ action: string }>("SELECT action FROM account_log WHERE user_id = ? ORDER BY id", id)).map((r) => r.action);
  return { id, phone, web, live, mail, log };
}

const call = async (handler: (r: Request, ctx: never) => Promise<Response>, route: string, token: string | null, data?: Record<string, unknown>, ctx?: unknown) => {
  const res = (await inRequest(new Map(), "203.0.113.80", () =>
    handler(
      new Request(`http://localhost${route}`, {
        method: data ? "POST" : "GET",
        headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
        body: data ? JSON.stringify(data) : undefined,
      }),
      ctx as never,
    ),
  )).answer as Response;
  return { status: res.status, json: await res.json(), headers: res.headers };
};
const overview = async (token: string | null) => call((await import("../src/app/api/v1/settings/security/route")).GET, "/api/v1/settings/security", token);
const signOut = async (token: string | null, id: string) =>
  call((await import("../src/app/api/v1/settings/security/devices/[id]/sign-out/route")).POST, `/api/v1/settings/security/devices/${id}/sign-out`, token, {}, { params: Promise.resolve({ id }) });
const others = async (token: string | null, data: Record<string, unknown>) =>
  call((await import("../src/app/api/v1/settings/security/sign-out-others/route")).POST, "/api/v1/settings/security/sign-out-others", token, data);
const alerts = async (token: string | null, data: Record<string, unknown>) =>
  call((await import("../src/app/api/v1/settings/security/alerts/route")).POST, "/api/v1/settings/security/alerts", token, data);

test("signed out, an expired access token, a revoked session and Terms not ticked: refused on every route, nothing changes", async () => {
  const { q } = await import("../src/lib/db");
  const a = await person();
  const routes = [overview, (t: string | null) => signOut(t, "0".repeat(32)), (t: string | null) => others(t, { password: PASSWORD }), (t: string | null) => alerts(t, { on: false, password: PASSWORD })];
  for (const r of routes) assert.equal((await r(null)).status, 401);
  // Expired: the same token 16 minutes on.
  mock.timers.enable({ apis: ["Date"], now: Date.now() + 16 * 60_000 });
  try {
    assert.equal((await overview(a.phone.accessToken)).status, 401);
    assert.equal((await others(a.phone.accessToken, { password: PASSWORD })).status, 401);
  } finally {
    mock.timers.reset();
  }
  assert.ok(await a.live(a.web), "nothing was signed out");
  // Revoked: the session row is gone, so a still-unexpired access token stops at once.
  const b = await person();
  await q.run("DELETE FROM sessions WHERE user_id = ? AND kind = 'app'", b.id);
  assert.equal((await overview(b.phone.accessToken)).status, 401);
  assert.equal((await alerts(b.phone.accessToken, { on: true })).status, 401);
  // Terms not ticked.
  const c = await person({ terms: false });
  const t = await overview(c.phone.accessToken);
  assert.equal(t.status, 403);
  assert.equal(t.json.termsNeeded, true);
});

test("the overview: exact fields, this phone marked current, device ids bound to the account and never a token hash, no-store", async () => {
  const { q, now } = await import("../src/lib/db");
  const a = await person();
  await q.run("INSERT INTO passkeys (user_id, credential_id, public_key, name, backed_up, created_at) VALUES (?, ?, 'pk', 'MacBook', true, ?)", a.id, `cred-${a.id}`, now());
  const r = await overview(a.phone.accessToken);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("cache-control"), "no-store");
  assert.deepEqual(Object.keys(r.json).sort(), ["devices", "email", "emailVerified", "maxPasskeys", "passkeys", "pendingEmail", "signinAlerts", "twoFactor"]);
  assert.equal(r.json.email, `appsec${n}@example.test`);
  assert.equal(r.json.twoFactor, false);
  assert.equal(r.json.signinAlerts, true);
  assert.equal(r.json.devices.length, 2);
  for (const d of r.json.devices) {
    assert.deepEqual(Object.keys(d).sort(), ["app", "current", "device", "id", "lastUsed", "signedIn"]);
    assert.match(d.id, /^[a-f0-9]{32}$/);
  }
  const phone = r.json.devices.find((d: { app: boolean }) => d.app);
  assert.equal(phone.current, true);
  assert.equal(phone.device, "Tess's iPhone");
  assert.equal(r.json.devices.find((d: { app: boolean }) => !d.app).current, false);
  const sessions = await q.all<{ token_hash: string }>("SELECT token_hash FROM sessions WHERE user_id = ?", a.id);
  for (const s of sessions) assert.ok(!JSON.stringify(r.json).includes(s.token_hash), "no token hash anywhere");
  assert.deepEqual(r.json.passkeys.map((k: object) => Object.keys(k).sort()), [["added", "id", "lastUsed", "name", "synced"]]);
  assert.equal(r.json.passkeys[0].synced, true);
});

test("two accounts: A never sees B's devices and can't sign one out; unknown, malformed and another's ids get the same 404", async () => {
  const { deviceId } = await import("../src/lib/sessions");
  const a = await person();
  const b = await person();
  const aList = (await overview(a.phone.accessToken)).json.devices.map((d: { id: string }) => d.id);
  const bList = (await overview(b.phone.accessToken)).json.devices.map((d: { id: string }) => d.id);
  assert.ok(aList.every((id: string) => !bList.includes(id)));
  // B's browser, by the id B's own screen shows, and by the id A's account would give that row.
  const bWebId = deviceId(b.id, b.web);
  const answers = [await signOut(a.phone.accessToken, bWebId), await signOut(a.phone.accessToken, deviceId(a.id, b.web)), await signOut(a.phone.accessToken, "f".repeat(32)), await signOut(a.phone.accessToken, "not-an-id")];
  for (const r of answers) assert.deepEqual([r.status, r.json], [404, { error: "That device wasn't found." }]);
  assert.ok(await b.live(b.web), "B's browser is still signed in");
  assert.deepEqual(await b.mail(), []);
});

test("signing out one device: ends that session on the server, never this phone, writes the log", async () => {
  const { deviceId } = await import("../src/lib/sessions");
  const { readAccessToken } = await import("../src/lib/app-auth");
  const a = await person();
  const phoneHash = readAccessToken(a.phone.accessToken)!.session;
  const self = await signOut(a.phone.accessToken, deviceId(a.id, phoneHash));
  assert.deepEqual([self.status, self.json], [400, { error: "To sign out this device, use Sign out." }]);

  const r = await signOut(a.phone.accessToken, deviceId(a.id, a.web));
  assert.deepEqual([r.status, r.json], [200, { ok: true }]);
  assert.equal(await a.live(a.web), false, "the browser's session is gone");
  assert.ok(await a.live(phoneHash), "this phone stays");
  assert.deepEqual(await a.mail(), [], "no email, as on the website");
  assert.ok((await a.log()).includes("signed_out"));
  // Again: already signed out, the same 404.
  assert.equal((await signOut(a.phone.accessToken, deviceId(a.id, a.web))).status, 404);
});

test("signing out every other device: one answer for a wrong password, then everything else ends and this phone gets new tokens", async () => {
  const { issueAppSession, readAccessToken } = await import("../src/lib/app-auth");
  const a = await person();
  const otherPhone = await issueAppSession(a.id, "Old iPad");
  const otherHash = readAccessToken(otherPhone.accessToken)!.session;

  for (const bad of [{ password: "wrong" }, {}, { password: 42 }]) {
    const r = await others(a.phone.accessToken, bad);
    assert.deepEqual([r.status, r.json], [403, { error: "That password or code isn't right." }]);
  }
  assert.ok((await a.live(a.web)) && (await a.live(otherHash)), "a failed check ends nothing");

  const r = await others(a.phone.accessToken, { password: PASSWORD });
  assert.equal(r.status, 200);
  assert.deepEqual(Object.keys(r.json).sort(), ["accessToken", "ended", "expiresIn", "refreshToken"]);
  assert.equal(r.json.ended, 2, "the browser and the iPad");
  assert.equal(await a.live(a.web), false);
  assert.equal(await a.live(otherHash), false);
  assert.equal((await overview(a.phone.accessToken)).status, 401, "this phone's old tokens stop too");
  const fresh = await overview(r.json.accessToken);
  assert.equal(fresh.status, 200);
  assert.deepEqual(fresh.json.devices.map((d: { device: string; current: boolean }) => [d.device, d.current]), [["Tess's iPhone", true]]);
  assert.deepEqual(await a.mail(), [], "no email, as on the website");
  assert.ok((await a.log()).includes("signed_out_others"));
});

test("two-step on: a wrong code gets the same answer as a wrong password; a right code passes once and is refused if replayed", async () => {
  const { newTotpSecret, totpCode, currentStep } = await import("../src/lib/totp");
  const secret = newTotpSecret();
  const a = await person({ twoStep: secret });
  const wrongCode = await alerts(a.phone.accessToken, { on: false, password: PASSWORD, code: "000000" });
  const wrongPassword = await alerts(a.phone.accessToken, { on: false, password: "nope", code: totpCode(secret, currentStep()) });
  assert.deepEqual([wrongCode.status, wrongCode.json], [403, { error: "That password or code isn't right." }]);
  assert.deepEqual(wrongPassword.json, wrongCode.json);

  const code = totpCode(secret, currentStep());
  const ok = await alerts(a.phone.accessToken, { on: false, password: PASSWORD, code });
  assert.deepEqual([ok.status, ok.json], [200, { ok: true, on: false }]);
  const replay = await others(a.phone.accessToken, { password: PASSWORD, code });
  assert.deepEqual([replay.status, replay.json], [403, { error: "That password or code isn't right." }]);
  assert.ok(await a.live(a.web), "the replay ended nothing");
});

test("sign-in alerts: on needs nothing; off needs the check, then writes the log; a body without on is 400", async () => {
  const { q } = await import("../src/lib/db");
  const a = await person();
  const flag = async () => Number((await q.get<{ s: number }>("SELECT signin_alerts AS s FROM users WHERE id = ?", a.id))!.s);
  assert.equal((await alerts(a.phone.accessToken, {})).status, 400);
  assert.equal((await alerts(a.phone.accessToken, { on: "false" })).status, 400);
  const noCheck = await alerts(a.phone.accessToken, { on: false });
  assert.equal(noCheck.status, 403);
  assert.equal(await flag(), 1);

  const off = await alerts(a.phone.accessToken, { on: false, password: PASSWORD });
  assert.deepEqual([off.status, off.json], [200, { ok: true, on: false }]);
  assert.equal(await flag(), 0);
  assert.deepEqual(await a.mail(), [], "no email, as on the website");

  const on = await alerts(a.phone.accessToken, { on: true });
  assert.deepEqual([on.status, on.json], [200, { ok: true, on: true }]);
  assert.equal(await flag(), 1);
  assert.deepEqual((await a.log()).filter((x) => x.startsWith("signin_alerts")), ["signin_alerts_off", "signin_alerts_on"]);
});

test("wrong tries share the website's step-up limit across routes: after 10 a right password is refused too, with Retry-After", async () => {
  const a = await person();
  for (let i = 0; i < 5; i++) assert.equal((await others(a.phone.accessToken, { password: "wrong" })).status, 403);
  for (let i = 0; i < 5; i++) assert.equal((await alerts(a.phone.accessToken, { on: false, password: "wrong" })).status, 403);
  const r = await others(a.phone.accessToken, { password: PASSWORD });
  assert.equal(r.status, 429);
  assert.equal(r.headers.get("retry-after"), "3600");
  assert.ok(await a.live(a.web), "nothing ended");
});

test("only the account owner: anything else is refused before any change", async () => {
  const { notAccountOwner } = await import("../src/lib/app-security");
  assert.equal(notAccountOwner({ role: "owner", id: 7, actor_id: 7 }), null);
  for (const u of [{ role: "member" as const, id: 7, actor_id: 9 }, { role: "owner" as const, id: 7, actor_id: 9 }, { role: "admin" as const, id: 7, actor_id: 7 }]) {
    const r = notAccountOwner(u as never)!;
    assert.equal(r.status, 403);
  }
});

test("after this phone refreshes, its old device id is stale: one 404, nothing ends, and the new list still marks it current", async () => {
  const { deviceId } = await import("../src/lib/sessions");
  const { readAccessToken, refreshAppSession } = await import("../src/lib/app-auth");
  const a = await person();
  const oldId = deviceId(a.id, readAccessToken(a.phone.accessToken)!.session);
  const next = await refreshAppSession(a.phone.refreshToken);
  assert.ok(next && "accessToken" in next, "the refresh worked");
  const stale = await signOut(next.accessToken, oldId);
  assert.deepEqual([stale.status, stale.json], [404, { error: "That device wasn't found." }]);
  assert.ok(await a.live(a.web), "nothing ended");
  const list = (await overview(next.accessToken)).json.devices;
  const me = list.find((d: { current: boolean }) => d.current);
  assert.equal(me.device, "Tess's iPhone");
  assert.notEqual(me.id, oldId);
});

test("wrong tries on the website and in the app count against the one step-up limit", async () => {
  const { stepUp } = await import("../src/lib/step-up");
  const a = await person();
  for (let i = 0; i < 5; i++) assert.ok(await stepUp(a.id, "wrong", ""), "a website try is refused");
  for (let i = 0; i < 5; i++) assert.equal((await alerts(a.phone.accessToken, { on: false, password: "wrong" })).status, 403);
  assert.equal((await others(a.phone.accessToken, { password: PASSWORD })).status, 429);
});

test("signing out every other device with two-step on: a right code passes, and the ops area ends too", async () => {
  const { q, now } = await import("../src/lib/db");
  const { hashToken } = await import("../src/lib/token-hash");
  const { newTotpSecret, totpCode, currentStep } = await import("../src/lib/totp");
  const secret = newTotpSecret();
  const a = await person({ twoStep: secret });
  await q.run("INSERT INTO admin_sessions (token_hash, user_id, created_at, last_seen_at, expires_at) VALUES (?,?,?,?,?)", hashToken(`ops-${a.id}`), a.id, now(), now(), now() + 3_600_000);
  const r = await others(a.phone.accessToken, { password: PASSWORD, code: totpCode(secret, currentStep()) });
  assert.equal(r.status, 200);
  assert.equal(r.json.ended, 2, "the browser and the ops area");
  assert.equal(await a.live(a.web), false);
  assert.equal(Number((await q.get<{ c: number }>("SELECT COUNT(*) AS c FROM admin_sessions WHERE user_id = ?", a.id))!.c), 0);
  assert.equal((await overview(r.json.accessToken)).status, 200);
});

test("two sign-out-others at once: only one gets new tokens, and those tokens work", async () => {
  const a = await person();
  const [x, y] = await Promise.all([others(a.phone.accessToken, { password: PASSWORD }), others(a.phone.accessToken, { password: PASSWORD })]);
  const won = [x, y].filter((r) => r.status === 200);
  assert.equal(won.length, 1, "one wins; the other is told to sign in again");
  assert.equal((await overview(won[0].json.accessToken)).status, 200);
});

test("signing out every other device is all or nothing: if its last step fails, this phone's tokens still work", async () => {
  const { q } = await import("../src/lib/db");
  const { refreshAppSession } = await import("../src/lib/app-auth");
  const a = await person();
  // The very last step can't be written: a pending email change is there, and may not be cleared.
  await q.run("UPDATE users SET pending_email = 'new@example.test', pending_email_token = 'waiting', pending_email_at = 1 WHERE id = ?", a.id);
  await q.run("ALTER TABLE users ADD CONSTRAINT still_pending CHECK (pending_email_token IS NOT NULL) NOT VALID");
  try {
    await assert.rejects(others(a.phone.accessToken, { password: PASSWORD }));
  } finally {
    await q.run("ALTER TABLE users DROP CONSTRAINT still_pending");
  }
  assert.ok(await a.live(a.web), "nothing else ended");
  assert.equal((await overview(a.phone.accessToken)).status, 200);
  assert.ok(!(await a.log()).includes("signed_out_others"));
  assert.ok(await refreshAppSession(a.phone.refreshToken), "and it can still renew");
});

test("one-device sign-outs share a limit of 30 an hour with the website", async () => {
  const { allow } = await import("../src/lib/ratelimit");
  const { DEVICE_SIGNOUT_BUCKET, deviceId } = await import("../src/lib/sessions");
  const a = await person();
  for (let i = 0; i < 30; i++) await allow(DEVICE_SIGNOUT_BUCKET, String(a.id), 30, 3_600_000);
  const r = await signOut(a.phone.accessToken, deviceId(a.id, a.web));
  assert.equal(r.status, 429);
  assert.equal(r.headers.get("retry-after"), "3600");
  assert.ok(await a.live(a.web));
});
