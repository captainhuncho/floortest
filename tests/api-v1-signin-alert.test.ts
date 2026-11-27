import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { testDataDir } from "./test-db";
import { inRequest } from "./request-scope";

// App sign-ins send the same "New sign-in" alert as the website (Safety P3, 27 Nov): only when the person has alerts on,
// through the same reserved mail budget, with a fixed device label (the app's own label never goes in the email).
process.env.DATA_DIR = testDataDir("ft-v1-signin-alert-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.RESEND_API_KEY;
delete process.env.VERCEL_ENV;
delete process.env.TURNSTILE_SECRET_KEY;
delete process.env.TURNSTILE_SITE_KEY;

const PASSWORD = "correct horse battery staple";
const NASTY = "<b>Evil</b> https://phish.example";
let n = 0;
let ipN = 0;
const freshIp = () => `198.51.100.${++ipN}`;
const device = () => crypto.randomBytes(24).toString("base64url");

const post = async (route: string, data: Record<string, unknown>) => {
  const mod = await import(`../src/app/api/v1/auth/${route}/route`);
  const res = (await inRequest(new Map(), freshIp(), () =>
    mod.POST(new Request(`http://localhost/api/v1/auth/${route}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(data) })),
  )).answer as Response;
  return { status: res.status, json: await res.json() };
};

async function user({ alerts = true } = {}) {
  const { q, now } = await import("../src/lib/db");
  const { hashPassword } = await import("../src/lib/password-hash");
  n++;
  const email = `alert${n}@example.test`;
  const id = Number(
    (await q.get<{ id: number }>(
      "INSERT INTO users (email, password_hash, name, handle, plan, kind, tz, created_at, email_verified_at, signin_alerts) VALUES (?, ?, ?, ?, 'free', 'dj', 'UTC', ?, ?, ?) RETURNING id",
      email,
      await hashPassword(PASSWORD),
      `Alert ${n}`,
      `alert${n}`,
      now(),
      now(),
      alerts ? 1 : 0,
    ))!.id,
  );
  return { id, email };
}

async function alerts(email: string) {
  const { q } = await import("../src/lib/db");
  return q.all<{ body: string; reserved: number }>("SELECT body, reserved FROM outbox WHERE to_email = ? AND subject = 'New sign-in to FloorTest'", email);
}

/** The emailed code is stored after the answer; set it to one the test knows, for this install's sign-in codes. */
async function knownCode(userId: number, deviceId: string, code = "123456") {
  const { q } = await import("../src/lib/db");
  const { env } = await import("../src/lib/env");
  const requester = crypto.createHash("sha256").update(`app-login:${deviceId}`).digest("hex");
  const hash = crypto.createHmac("sha256", env.secret).update(`${userId}:${code}`).digest("hex");
  let set = 0;
  for (let i = 0; i < 50 && !set; i++) {
    set = (await q.run("UPDATE sign_in_codes SET code_hash = ? WHERE user_id = ? AND requester = ?", hash, userId, requester)).changes;
    if (!set) await new Promise((r) => setTimeout(r, 20));
  }
  assert.ok(set, "a code was stored for this install");
  return code;
}

test("an app password sign-in sends the alert, reserved, with a fixed device label", async () => {
  const u = await user();
  const r = await post("login", { email: u.email, password: PASSWORD, device: NASTY });
  assert.equal(r.status, 200);
  const sent = await alerts(u.email);
  assert.equal(sent.length, 1, "one alert");
  assert.equal(sent[0].reserved, 1, "through the same reserved budget as the website's alert");
  assert.match(sent[0].body, /Device: FloorTest app/);
  assert.doesNotMatch(sent[0].body, /Evil|phish/, "the app's own label never reaches the email");
});

test("no alert when the person has turned alerts off", async () => {
  const u = await user({ alerts: false });
  assert.equal((await post("login", { email: u.email, password: PASSWORD })).status, 200);
  assert.equal((await alerts(u.email)).length, 0);
});

test("a wrong password sends no sign-in alert", async () => {
  const u = await user();
  assert.equal((await post("login", { email: u.email, password: "wrong one" })).status, 401);
  assert.equal((await alerts(u.email)).length, 0);
});

test("an app sign-in with an emailed code sends the alert and names the method", async () => {
  const u = await user();
  const deviceId = device();
  const asked = await post("code", { email: u.email, deviceId });
  assert.equal(asked.status, 200);
  const code = await knownCode(u.id, deviceId);
  const r = await post("code/verify", { email: u.email, deviceId, pass: asked.json.pass, code, device: NASTY });
  assert.equal(r.status, 200);
  const sent = await alerts(u.email);
  assert.equal(sent.length, 1);
  assert.match(sent[0].body, /Method: email code/);
  assert.match(sent[0].body, /Device: FloorTest app/);
  assert.doesNotMatch(sent[0].body, /Evil|phish/);
});
