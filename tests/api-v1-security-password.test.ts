import { mock, test } from "node:test";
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
const setByEmail = async (token: string | null, data: Record<string, unknown> = {}) =>
  call((await import("../src/app/api/v1/settings/security/password/email/route")).POST, "/api/v1/settings/security/password/email", token, data);
const good = { current: PASSWORD, password: NEXT, confirm: NEXT };

test("signed out, an expired access token, a revoked session and Terms not ticked: refused, nothing changes or is sent", async () => {
  const { q } = await import("../src/lib/db");
  const a = await person();
  const before = await a.hash();
  for (const r of [(t: string | null) => change(t, good), (t: string | null) => setByEmail(t)]) assert.equal((await r(null)).status, 401);
  mock.timers.enable({ apis: ["Date"], now: Date.now() + 16 * 60_000 });
  try {
    assert.equal((await change(a.phone.accessToken, good)).status, 401);
    assert.equal((await setByEmail(a.phone.accessToken)).status, 401);
  } finally {
    mock.timers.reset();
  }
  const b = await person();
  await q.run("DELETE FROM sessions WHERE user_id = ? AND kind = 'app'", b.id);
  assert.equal((await change(b.phone.accessToken, good)).status, 401);
  assert.equal((await setByEmail(b.phone.accessToken)).status, 401);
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

test("set a password by email: only to the account's own confirmed address, limited, and never a false 'sent'", async () => {
  const { q, now } = await import("../src/lib/db");
  const a = await person();
  // A stranger asking the public form for this address three times doesn't stop the account holder's own request.
  for (let i = 0; i < 3; i++) await q.run("INSERT INTO rate_events (bucket, key, created_at) VALUES ('reset_email', ?, ?)", a.email, now());
  const first = await setByEmail(a.phone.accessToken, { email: "someone-else@example.test" });
  assert.equal(first.status, 200);
  assert.deepEqual(first.json, { ok: true });
  const sent = await a.mail();
  assert.deepEqual(sent.map((m) => m.subject), ["Reset your FloorTest password"]);
  assert.equal(sent[0].to, a.email, "sent to the account's own address only");
  // The link itself isn't kept in the outbox, and the reset row holds only its hash, valid for an hour.
  assert.ok(!/\/reset\/[A-Za-z0-9_-]{20,}/.test(sent[0].body), "the outbox keeps no usable link");
  const rows = await q.all<{ expires_at: number }>("SELECT expires_at FROM password_resets WHERE user_id = ?", a.id);
  assert.equal(rows.length, 1);
  assert.ok(Number(rows[0].expires_at) > Date.now() + 55 * 60_000 && Number(rows[0].expires_at) <= Date.now() + 3_600_000);
  for (let i = 0; i < 2; i++) assert.deepEqual((await setByEmail(a.phone.accessToken)).json, { ok: true });
  const held = await setByEmail(a.phone.accessToken);
  assert.equal(held.status, 429, "told to wait, not told it was sent");
  assert.equal(held.headers.get("retry-after"), "3600");
  assert.equal((await a.mail()).length, 3, "three an hour per account");
  // The address's own ceiling, shared with the website's form, holds too.
  const b = await person();
  for (let i = 0; i < 10; i++) await q.run("INSERT INTO rate_events (bucket, key, created_at) VALUES ('reset_email', ?, ?)", b.email, now());
  assert.equal((await setByEmail(b.phone.accessToken)).status, 429);
  assert.deepEqual(await b.mail(), []);
  // Not confirmed yet: nothing sent.
  const u = await person({ verified: false });
  assert.equal((await overview(u.phone.accessToken)).json.emailVerified, false, "so the app can say to confirm the email first");
  assert.equal((await overview(a.phone.accessToken)).json.emailVerified, true);
  assert.deepEqual((await setByEmail(u.phone.accessToken)).json, { ok: true });
  assert.deepEqual(await u.mail(), []);
});
