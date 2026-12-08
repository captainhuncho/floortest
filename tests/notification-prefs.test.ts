import { test } from "node:test";
import assert from "node:assert/strict";
import { testDataDir } from "./test-db";
import { inRequest } from "./request-scope";

// A choice per kind of notification (board #434 part B): defaults, each person's own rows only, the bell leaving out
// what a person turned off, and the app's settings API reading and saving the choices.
process.env.DATA_DIR = testDataDir("ft-notification-prefs-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.S3_BUCKET;
delete process.env.SCAN_URL;
delete process.env.RESEND_API_KEY;
delete process.env.VERCEL_ENV;
delete process.env.ADMIN_EMAILS;

let serial = 0;
async function person() {
  const { q, now } = await import("../src/lib/db");
  const t = now();
  const n = ++serial;
  return Number((await q.get<{ id: number }>(
    "INSERT INTO users (email, password_hash, name, handle, plan, kind, tz, created_at, email_verified_at) VALUES (?, 'h', ?, ?, 'pro', 'dj', 'UTC', ?, ?) RETURNING id",
    `prefs${n}@example.test`, `Prefs ${n}`, `prefsdesk${n}`, t, t,
  ))!.id);
}

const run = async (fn: () => Promise<Response>, ip = "203.0.113.90") => (await inRequest(new Map(), ip, fn)).answer as Response;

async function signedIn(id: number) {
  const { issueAppSession } = await import("../src/lib/app-auth");
  const terms = await import("../src/app/api/v1/terms/route");
  const { accessToken } = await issueAppSession(id, "test");
  const termsReq = (body?: unknown) => new Request("http://localhost/api/v1/terms", {
    method: body === undefined ? "GET" : "POST",
    headers: { authorization: `Bearer ${accessToken}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const state = await (await run(async () => terms.GET(termsReq()))).json();
  await run(async () => terms.POST(termsReq({ tick: true, hash: state.hash })));
  return accessToken;
}

const settings = async (token: string, method: "GET" | "POST", body?: unknown) => {
  const route = await import("../src/app/api/v1/settings/notifications/route");
  const r = new Request("http://localhost/api/v1/settings/notifications", {
    method,
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return run(async () => (method === "GET" ? route.GET(r) : route.POST(r)));
};

test("no rows means the defaults; unknown kinds or choices are refused whole", async () => {
  const { choicesFor, readChoices, DEFAULT_CHOICES } = await import("../src/lib/notification-prefs");
  const a = await person();
  assert.deepEqual(await choicesFor(a), DEFAULT_CHOICES);
  assert.deepEqual(readChoices({ plays: "off", downloads: "email" }), { plays: "off", downloads: "email" });
  assert.equal(readChoices({ plays: "loud" }), null);
  assert.equal(readChoices({ everything: "off" }), null);
  assert.equal(readChoices(["plays"]), null);
  assert.equal(readChoices(null), null);
});

test("each person sees and changes only their own choices", async () => {
  const { q, asPerson } = await import("../src/lib/db");
  const { choicesFor, saveChoices } = await import("../src/lib/notification-prefs");
  const a = await person();
  const b = await person();
  await saveChoices(a, { plays: "off" });
  await saveChoices(b, { plays: "email" });
  assert.equal((await choicesFor(a)).plays, "off");
  assert.equal((await choicesFor(b)).plays, "email");
  // Saving again updates the same row.
  await saveChoices(a, { plays: "in_app" });
  assert.equal((await q.all("SELECT kind FROM notification_prefs WHERE user_id = ?", a)).length, 1);

  // As B: A's row can't be read, changed, deleted, or written in A's name.
  const seen = await asPerson(b, () => q.all<{ user_id: number }>("SELECT user_id FROM notification_prefs"));
  assert.deepEqual(seen.map((r) => Number(r.user_id)), [b]);
  await asPerson(b, () => q.run("UPDATE notification_prefs SET channel = 'off' WHERE user_id = ?", a));
  await asPerson(b, () => q.run("DELETE FROM notification_prefs WHERE user_id = ?", a));
  assert.equal((await choicesFor(a)).plays, "in_app");
  await assert.rejects(asPerson(b, () => q.run("INSERT INTO notification_prefs (user_id, kind, channel, updated_at) VALUES (?, 'opens', 'off', 1)", a)));
  assert.equal((await choicesFor(a)).opens, "in_app");
});

test("the bell leaves out a kind the person turned off, and brings it back when turned on", async () => {
  const { q, now } = await import("../src/lib/db");
  const { notificationsFor } = await import("../src/lib/notifications");
  const { saveChoices } = await import("../src/lib/notification-prefs");
  const a = await person();
  const ann = Number((await q.get<{ id: number }>("INSERT INTO announcements (title, body, href, created_at) VALUES ('Hello', 'b', '/dashboard', ?) RETURNING id", now()))!.id);
  await q.run("INSERT INTO announcement_recipients (announcement_id, user_id) VALUES (?, ?)", ann, a);
  const row = await q.get<Record<string, unknown>>("SELECT * FROM users WHERE id = ?", a);
  const user = { ...row, id: a, actor_id: a, role: "owner" } as never as import("../src/lib/db").User;
  const titles = async () => (await notificationsFor(user)).items.map((i) => i.title);
  assert.ok((await titles()).includes("Hello"));
  await saveChoices(a, { announcements: "off" });
  assert.ok(!(await titles()).includes("Hello"));
  await saveChoices(a, { announcements: "email" });
  assert.ok((await titles()).includes("Hello"));
});

test("settings API: kinds come back with the alerts, save partially, and bad choices change nothing", async () => {
  const a = await person();
  const token = await signedIn(a);
  const first = await (await settings(token, "GET")).json();
  assert.equal(first.kinds.plays, "in_app");
  assert.equal(first.kinds.submissions, "email");

  const saved = await settings(token, "POST", { kinds: { plays: "off", downloads: "email" } });
  assert.equal(saved.status, 200);
  const after = await saved.json();
  assert.equal(after.kinds.plays, "off");
  assert.equal(after.kinds.downloads, "email");
  assert.equal(after.kinds.opens, "in_app");
  assert.equal(after.mode, first.mode);

  assert.equal((await settings(token, "POST", { kinds: { plays: "loud" } })).status, 400);
  assert.equal((await settings(token, "POST", { kinds: { nope: "off" } })).status, 400);
  assert.equal((await settings(token, "POST", { kinds: "off" })).status, 400);
  assert.equal((await (await settings(token, "GET")).json()).kinds.plays, "off");
});
