import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { testDataDir } from "./test-db";
import { inRequest } from "./request-scope";

// App waitlist (board #168, slice B): POST /api/v1/waitlist uses the website's waitlist rules (src/lib/waitlist.ts),
// answers the same whether or not the email is listed or has an account, caps tries before any write, and stores no
// install id. The website's own form keeps its honeypot, connection cap and bot check.
process.env.DATA_DIR = testDataDir("ft-v1-waitlist-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.RESEND_API_KEY;
delete process.env.VERCEL_ENV;
delete process.env.TURNSTILE_SITE_KEY;
delete process.env.TURNSTILE_SECRET_KEY;

let n = 0;
let ipN = 0;
const freshIp = () => `198.51.100.${++ipN}`;
const device = () => crypto.randomBytes(24).toString("base64url");
const freshEmail = () => `wait${++n}@example.test`;

async function call(init: { body?: string | Record<string, unknown>; headers?: Record<string, string> }, ip = freshIp()) {
  const { POST } = await import("../src/app/api/v1/waitlist/route");
  const body = typeof init.body === "string" ? init.body : JSON.stringify(init.body ?? {});
  const req = new Request("http://localhost/api/v1/waitlist", { method: "POST", headers: { "content-type": "application/json", ...init.headers }, body });
  const res = (await inRequest(new Map(), ip, () => POST(req))).answer as Response;
  return { status: res.status, json: await res.json(), headers: res.headers };
}
const join = (body: Record<string, unknown>, ip?: string) => call({ body }, ip);

async function rows(email: string) {
  const { q } = await import("../src/lib/db");
  return q.all<{ email: string; source: string }>("SELECT email, source FROM waitlist WHERE email = ?", email);
}

async function count(bucket: string, key: string) {
  const { q } = await import("../src/lib/db");
  return Number((await q.get<{ n: number }>("SELECT COUNT(*) AS n FROM rate_events WHERE bucket = ? AND key = ?", bucket, key))!.n);
}

async function clearAll() {
  const { q } = await import("../src/lib/db");
  await q.run("DELETE FROM rate_events WHERE bucket = 'app_waitlist_all'");
}

test("a new email is listed from the app, and the answer doesn't echo it", async () => {
  await clearAll();
  const email = freshEmail();
  const r = await join({ email, deviceId: device() });
  assert.equal(r.status, 202);
  assert.deepEqual(r.json, { ok: true, message: "You're on the list. We'll email you when there's a place." });
  assert.ok(!JSON.stringify(r.json).includes(email), "the email isn't in the answer");
  assert.deepEqual(await rows(email), [{ email, source: "app" }]);
  assert.equal(r.headers.get("access-control-allow-origin"), null, "no CORS: the app is native");
});

test("new, already listed and an email with an account all get the same answer", async () => {
  await clearAll();
  const { q, now } = await import("../src/lib/db");
  const listed = freshEmail();
  await join({ email: listed });
  const account = freshEmail();
  await q.run("INSERT INTO users (email, password_hash, name, handle, plan, kind, tz, created_at) VALUES (?, 'h', 'Has Account', ?, 'free', 'dj', 'UTC', ?)", account, `acct${n}`, now());
  const answers = [await join({ email: freshEmail() }), await join({ email: listed }), await join({ email: account })];
  for (const a of answers) assert.equal(a.status, 202);
  assert.deepEqual(answers[1].json, answers[0].json);
  assert.deepEqual(answers[2].json, answers[0].json);
  assert.equal((await rows(listed)).length, 1, "a second try leaves the one row");
});

test("a bad email or install id gets 400 and writes nothing", async () => {
  await clearAll();
  assert.equal((await join({ email: "not-an-email" })).status, 400);
  assert.equal((await join({})).status, 400);
  const email = freshEmail();
  const r = await join({ email, deviceId: "short" });
  assert.equal(r.status, 400);
  assert.deepEqual(await rows(email), []);
  assert.equal(await count("app_waitlist_email", email), 0, "refused before any cap is counted");
});

test("a body over 2 KB gets 413, even when Content-Length says it's small", async () => {
  await clearAll();
  const email = freshEmail();
  const big = JSON.stringify({ email, pad: "x".repeat(3000) });
  assert.equal((await call({ body: big })).status, 413);
  assert.equal((await call({ body: big, headers: { "content-length": "40" } })).status, 413, "a lying Content-Length");
  assert.equal((await call({ body: "{}", headers: { "content-length": "999999" } })).status, 413, "a big Content-Length alone");
  assert.deepEqual(await rows(email), []);
});

test("the install id is never written anywhere", async () => {
  await clearAll();
  const { q } = await import("../src/lib/db");
  const id = device();
  await join({ email: freshEmail(), deviceId: id });
  const found = await q.get("SELECT 1 FROM rate_events WHERE key = ?", id);
  assert.equal(found, undefined, "only a hash of it keys the cap");
  const cols = await q.all<{ column_name: string }>("SELECT column_name FROM information_schema.columns WHERE table_name = 'waitlist'");
  assert.ok(!cols.some((c) => /device/i.test(c.column_name)), "the waitlist has no install id column");
});

test("each cap answers 429, and a refused try never uses the shared daily total", async () => {
  await clearAll();
  const { APP_WAITLIST_CAPS } = await import("../src/app/api/v1/waitlist/route");
  const all = () => count("app_waitlist_all", "all");

  // Per email: counts tries whether or not the email is listed.
  const email = freshEmail();
  for (let i = 0; i < APP_WAITLIST_CAPS.emailDay; i++) assert.equal((await join({ email })).status, 202);
  let before = await all();
  assert.equal((await join({ email })).status, 429);
  assert.equal(await all(), before, "no shared slot used");

  // Per connection.
  const ip = freshIp();
  for (let i = 0; i < APP_WAITLIST_CAPS.ipDay; i++) assert.equal((await join({ email: freshEmail() }, ip)).status, 202);
  before = await all();
  const over = freshEmail();
  assert.equal((await join({ email: over }, ip)).status, 429);
  assert.equal(await all(), before);
  assert.deepEqual(await rows(over), [], "nothing written past the cap");

  // Per install (an extra brake).
  const id = device();
  for (let i = 0; i < APP_WAITLIST_CAPS.deviceDay; i++) assert.equal((await join({ email: freshEmail(), deviceId: id })).status, 202);
  before = await all();
  assert.equal((await join({ email: freshEmail(), deviceId: id })).status, 429);
  assert.equal(await all(), before);

  // The shared daily total.
  const { q } = await import("../src/lib/db");
  await clearAll();
  for (let i = 0; i < APP_WAITLIST_CAPS.allDay; i++) await q.run("INSERT INTO rate_events (bucket, key, created_at) VALUES ('app_waitlist_all', 'all', ?)", Date.now() - 60_000);
  const late = freshEmail();
  assert.equal((await join({ email: late })).status, 429);
  assert.equal(await all(), APP_WAITLIST_CAPS.allDay, "the refused slot was handed back");
  assert.deepEqual(await rows(late), []);
  await clearAll();
});

test("SQL in the email is stored as text and changes nothing else", async () => {
  await clearAll();
  const { q } = await import("../src/lib/db");
  const before = Number((await q.get<{ n: number }>("SELECT COUNT(*) AS n FROM waitlist"))!.n);
  // No spaces, so it passes the email shape and reaches the insert.
  const nasty = `x'or'1'='1');delete/**/from/**/waitlist;--@example.test`;
  const r = await join({ email: nasty });
  assert.equal(r.status, 202, "it is a valid-looking address, so it's listed as text");
  const after = Number((await q.get<{ n: number }>("SELECT COUNT(*) AS n FROM waitlist"))!.n);
  assert.equal(after, before + 1, "one row added, none removed");
  const stored = await q.get<{ n: number }>("SELECT COUNT(*) AS n FROM waitlist WHERE email LIKE ?", "%delete/**/from/**/waitlist%");
  assert.equal(Number(stored!.n), 1, "the text itself is the stored email");
});

test("the website's waitlist still refuses without the bot check and lists with it", async () => {
  const { q } = await import("../src/lib/db");
  const { joinWaitlist } = await import("../src/app/waitlist/actions");
  const { BOT_MESSAGE } = await import("../src/lib/turnstile");
  const form = (email: string, extra: Record<string, string> = {}) => {
    const f = new FormData();
    f.set("email", email);
    f.set("name", "  Web Person  ");
    f.set("handle", "Web Person!");
    f.set("source", "home");
    for (const [k, v] of Object.entries(extra)) f.set(k, v);
    return f;
  };
  const run = async (f: FormData) => (await inRequest(new Map(), freshIp(), () => joinWaitlist(undefined, f))).answer;

  await q.run("INSERT INTO switches (key, on_, updated_at) VALUES ('bot_check', 1, ?) ON CONFLICT (key) DO UPDATE SET on_ = 1", Date.now());
  process.env.TURNSTILE_SITE_KEY = "site";
  process.env.TURNSTILE_SECRET_KEY = "secret";
  try {
    const refused = freshEmail();
    assert.deepEqual(await run(form(refused)), { error: BOT_MESSAGE }, "no token with the check on");
    assert.deepEqual(await rows(refused), []);
  } finally {
    delete process.env.TURNSTILE_SITE_KEY;
    delete process.env.TURNSTILE_SECRET_KEY;
  }

  const listed = freshEmail();
  assert.deepEqual(await run(form(listed)), { ok: true });
  const row = await q.get<{ name: string; handle: string; source: string }>("SELECT name, handle, source FROM waitlist WHERE email = ?", listed);
  assert.deepEqual(row, { name: "Web Person", handle: "webperson", source: "home" }, "trimmed and cleaned as before");
  assert.deepEqual(await run(form(freshEmail(), { website: "filled" })), { ok: true }, "the honeypot still answers ok");
  assert.deepEqual(await run(form("nope")), { error: "Enter a valid email." });
});
