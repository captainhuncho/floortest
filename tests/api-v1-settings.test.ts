import { test } from "node:test";
import assert from "node:assert/strict";
import { testDataDir } from "./test-db";
import { inRequest } from "./request-scope";

// Board #212: the app's Settings routes (contract cleared by Safety, 29 Nov). Each works on the signed-in person's own
// account only, reads named keys, answers one fixed 400, and sends back only the fields its screen uses.
process.env.DATA_DIR = testDataDir("ft-api-v1-settings-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.RESEND_API_KEY;
delete process.env.VERCEL_ENV;

let ipN = 0;
const run = async (fn: () => Promise<Response>) => (await inRequest(new Map(), `203.0.113.${++ipN % 250}`, fn)).answer as Response;
const req = (token: string | null, route: string, init: { method?: string; body?: unknown } = {}) =>
  new Request(`http://localhost/api/v1/settings/${route}`, {
    method: init.method ?? "GET",
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), "content-type": "application/json" },
    ...(init.body === undefined ? {} : { body: typeof init.body === "string" ? init.body : JSON.stringify(init.body) }),
  });

let n = 0;
/** A person with an app session who has ticked the Terms. */
async function person() {
  const { q, now } = await import("../src/lib/db");
  const k = ++n;
  const id = Number(
    (await q.get<{ id: number }>(
      "INSERT INTO users (email, password_hash, name, first_name, last_name, handle, plan, kind, tz, created_at, email_verified_at) VALUES (?, 'h', ?, 'Ada', 'Mensah', ?, 'free', 'dj', 'UTC', ?, ?) RETURNING id",
      `set${k}@example.test`, `Set ${k}`, `setuser${k}`, now(), now(),
    ))!.id,
  );
  const { issueAppSession } = await import("../src/lib/app-auth");
  const { accessToken } = await issueAppSession(id, "test");
  const terms = await import("../src/app/api/v1/terms/route");
  const call = (init: RequestInit = {}) => new Request("http://localhost/api/v1/terms", { ...init, headers: { authorization: `Bearer ${accessToken}`, "content-type": "application/json" } });
  const state = await (await run(async () => terms.GET(call()))).json();
  await run(async () => terms.POST(call({ method: "POST", body: JSON.stringify({ tick: true, hash: state.hash }) })));
  return { id, token: accessToken, handle: `setuser${k}` };
}

const routes = async () => ({
  profile: await import("../src/app/api/v1/settings/profile/route"),
  alerts: await import("../src/app/api/v1/settings/notifications/route"),
  emails: await import("../src/app/api/v1/settings/emails/route"),
  email: await import("../src/app/api/v1/settings/emails/[id]/route"),
  receiving: await import("../src/app/api/v1/settings/receiving/route"),
  unblock: await import("../src/app/api/v1/settings/receiving/unblock/route"),
  pause: await import("../src/app/api/v1/settings/pause/route"),
  resume: await import("../src/app/api/v1/settings/resume/route"),
});
const keys = async (res: Response) => Object.keys(await res.json()).sort();

test("signed out gets 401 on every Settings route", async () => {
  const r = await routes();
  const ctx = { params: Promise.resolve({ id: "1" }) };
  for (const res of [
    await run(() => r.profile.GET(req(null, "profile"))),
    await run(() => r.profile.POST(req(null, "profile", { method: "POST", body: {} }))),
    await run(() => r.alerts.GET(req(null, "notifications"))),
    await run(() => r.alerts.POST(req(null, "notifications", { method: "POST", body: {} }))),
    await run(() => r.emails.GET(req(null, "emails"))),
    await run(() => r.email.GET(req(null, "emails/1"), ctx)),
    await run(() => r.receiving.GET(req(null, "receiving"))),
    await run(() => r.receiving.POST(req(null, "receiving", { method: "POST", body: {} }))),
    await run(() => r.unblock.POST(req(null, "receiving/unblock", { method: "POST", body: {} }))),
    await run(() => r.pause.POST(req(null, "pause", { method: "POST", body: {} }))),
    await run(() => r.resume.POST(req(null, "resume", { method: "POST" }))),
  ])
    assert.equal(res.status, 401);
});

test("profile: reads and saves only the caller's own, with exactly the named fields", async () => {
  const r = await routes();
  const a = await person();
  const b = await person();
  const got = await run(() => r.profile.GET(req(a.token, "profile")));
  assert.deepEqual(await keys(got), ["firstName", "handle", "imageUrl", "kind", "kindNote", "lastName", "links", "name", "pageStyle", "roleLine", "verified"]);
  const saved = await run(() =>
    r.profile.POST(req(a.token, "profile", { method: "POST", body: { name: "Ada M", roleLine: " Selector ", pageStyle: "stage", links: [{ platform: "website", url: "https://ada.example.test" }], handle: "stolen", id: b.id } })),
  );
  assert.equal(saved.status, 200);
  const body = await saved.json();
  assert.equal(body.name, "Ada M");
  assert.equal(body.roleLine, "Selector");
  assert.equal(body.pageStyle, "stage");
  assert.equal(body.handle, a.handle, "the link name is read-only here");
  assert.equal(body.links.length, 1);
  const other = await (await run(() => r.profile.GET(req(b.token, "profile")))).json();
  assert.equal(other.name, `Set ${n}`, "B is untouched");
  assert.equal(other.roleLine, "");
});

test("profile: wrong types get the fixed 400 that never repeats input; unsafe links are refused", async () => {
  const r = await routes();
  const a = await person();
  for (const body of [{ name: 42 }, { kind: "pirate" }, { pageStyle: "<b>" }, { links: "x" }, { links: [{ platform: 1, url: "y" }] }]) {
    const res = await run(() => r.profile.POST(req(a.token, "profile", { method: "POST", body })));
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.doesNotMatch(JSON.stringify(await res.json()), /pirate|<b>/);
  }
  for (const url of ["javascript:alert(1)", "data:text/html,x"]) {
    const res = await run(() => r.profile.POST(req(a.token, "profile", { method: "POST", body: { links: [{ platform: "website", url }] } })));
    assert.equal(res.status, 400, url);
  }
  // Same as the website: a plain http website link is kept as typed (slotLink), never another scheme.
  const http = await (await run(() => r.profile.POST(req(a.token, "profile", { method: "POST", body: { links: [{ platform: "website", url: "http://plain.example.test" }] } })))).json();
  assert.ok(http.links.every((l: { url: string }) => /^https?:\/\//.test(l.url)));
  const res = await run(() => r.profile.POST(req(a.token, "profile", { method: "POST", body: { firstName: "  " } })));
  assert.equal(res.status, 400, "first name stays required");
});

test("profile: a script in the name or role line is stored and returned as text", async () => {
  const r = await routes();
  const a = await person();
  const evil = `<img src=x onerror=alert(1)>`;
  const res = await run(() => r.profile.POST(req(a.token, "profile", { method: "POST", body: { name: evil, roleLine: evil.slice(0, 60) } })));
  const body = await res.json();
  assert.equal(body.name, evil);
  assert.equal(body.roleLine, evil.slice(0, 60));
});

test("notifications: own alerts only, website rules, named fields", async () => {
  const r = await routes();
  const a = await person();
  const b = await person();
  assert.deepEqual(await keys(await run(() => r.alerts.GET(req(a.token, "notifications")))), ["alerts", "digestHour", "email", "kindChoices", "kinds", "marketing", "mode", "product", "quietEnd", "quietStart", "tz"]);
  const res = await run(() => r.alerts.POST(req(a.token, "notifications", { method: "POST", body: { mode: "instant", quietStart: 22, quietEnd: 7, tz: "Not/AZone", marketing: true } })));
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.equal(body.mode, "instant");
  assert.deepEqual([body.quietStart, body.quietEnd, body.tz, body.marketing], [22, 7, "UTC", true]);
  const cleared = await (await run(() => r.alerts.POST(req(a.token, "notifications", { method: "POST", body: { quiet: false } })))).json();
  assert.deepEqual([cleared.quietStart, cleared.quietEnd], [null, null]);
  for (const bad of [{ mode: "loud" }, { digestHour: 24 }, { quietStart: 1.5 }, { alerts: "yes" }])
    assert.equal((await run(() => r.alerts.POST(req(a.token, "notifications", { method: "POST", body: bad })))).status, 400, JSON.stringify(bad));
  const other = await (await run(() => r.alerts.GET(req(b.token, "notifications")))).json();
  assert.equal(other.mode, "digest", "B is untouched");
  assert.equal(other.email, `set${n}@example.test`);
});

test("emails: the caller's own last receiver emails; anyone else's id gets the same 404 as one that doesn't exist", async () => {
  const r = await routes();
  const a = await person();
  const b = await person();
  const { queueMail, HIDDEN } = await import("../src/lib/mail");
  const mine = await queueMail({ userId: a.id, audience: "receiver", to: `set${n - 1}@example.test`, subject: "Hi A", body: "Code 917263", secrets: ["917263"] });
  const theirs = await queueMail({ userId: b.id, audience: "receiver", to: `set${n}@example.test`, subject: "Hi B", body: "B only" });
  const sender = await queueMail({ userId: a.id, audience: "sender", to: "s@example.test", subject: "Not a receiver email", body: "x" });
  const list = await (await run(() => r.emails.GET(req(a.token, "emails")))).json();
  const ids = list.emails.map((m: { id: number }) => m.id);
  assert.ok(ids.includes(mine) && !ids.includes(theirs) && !ids.includes(sender), JSON.stringify(ids));
  for (const m of list.emails) assert.deepEqual(Object.keys(m).sort(), ["id", "sentAt", "status", "subject"]);
  const one = await run(() => r.email.GET(req(a.token, `emails/${mine}`), { params: Promise.resolve({ id: String(mine) }) }));
  const mail = await one.json();
  assert.equal(mail.body, `Code ${HIDDEN}`);
  assert.deepEqual(Object.keys(mail).sort(), ["body", "id", "sentAt", "status", "subject"]);
  const answers: [number, string][] = [];
  for (const id of [String(theirs), String(sender), "999999", "abc"]) {
    const res = await run(() => r.email.GET(req(a.token, `emails/${id}`), { params: Promise.resolve({ id }) }));
    answers.push([res.status, await res.text()]);
  }
  assert.ok(answers.every(([s, t]) => s === 404 && t === answers[0][1]), JSON.stringify(answers));
});

test("receiving: reroute, pause and resume on the caller's own desk; blocked senders show name and date only", async () => {
  const r = await routes();
  const a = await person();
  const b = await person();
  const { q, now } = await import("../src/lib/db");
  const sa = Number((await q.get<{ id: number }>("INSERT INTO senders (user_id, email, name, created_at, blocked_at) VALUES (?, 'blocked@example.test', 'Blocked One', ?, ?) RETURNING id", a.id, now(), now()))!.id);
  const sb = Number((await q.get<{ id: number }>("INSERT INTO senders (user_id, email, name, created_at, blocked_at) VALUES (?, 'theirs@example.test', 'Theirs', ?, ?) RETURNING id", b.id, now(), now()))!.id);

  const view = await (await run(() => r.receiving.GET(req(a.token, "receiving")))).json();
  assert.deepEqual(Object.keys(view).sort(), ["blocked", "pauseMessage", "pauseUntil", "paused", "rerouteClosed"]);
  assert.deepEqual(view.blocked.map((s: object) => Object.keys(s).sort()), [["blockedAt", "id", "name"]]);
  assert.doesNotMatch(JSON.stringify(view), /@example\.test/, "no sender email");

  assert.equal((await (await run(() => r.receiving.POST(req(a.token, "receiving", { method: "POST", body: { rerouteClosed: true } })))).json()).rerouteClosed, true);
  assert.equal((await run(() => r.receiving.POST(req(a.token, "receiving", { method: "POST", body: { rerouteClosed: "yes" } })))).status, 400);

  const paused = await (await run(() => r.pause.POST(req(a.token, "pause", { method: "POST", body: { message: "<b>Back soon</b>", until: "2099-01-02", tzOffsetMinutes: 60 } })))).json();
  assert.equal(paused.paused, true);
  assert.equal(paused.pauseMessage, "<b>Back soon</b>");
  assert.equal(paused.pauseUntil, Date.parse("2099-01-02T00:00:00Z") + 3_600_000);
  assert.equal((await run(() => r.pause.POST(req(a.token, "pause", { method: "POST", body: { tzOffsetMinutes: 5000 } })))).status, 400);
  assert.equal((await (await run(() => r.resume.POST(req(a.token, "resume", { method: "POST" })))).json()).paused, false);

  const other = await (await run(() => r.receiving.GET(req(b.token, "receiving")))).json();
  assert.equal(other.rerouteClosed, false, "B's desk untouched");
  assert.equal(other.paused, false);

  const theirs = await run(() => r.unblock.POST(req(a.token, "receiving/unblock", { method: "POST", body: { senderId: sb } })));
  const missing = await run(() => r.unblock.POST(req(a.token, "receiving/unblock", { method: "POST", body: { senderId: 99_999_999 } })));
  assert.equal(theirs.status, 404);
  assert.deepEqual(await theirs.json(), await missing.json(), "same answer for someone else's sender and a missing one");
  assert.ok((await q.get<{ blocked_at: number | null }>("SELECT blocked_at FROM senders WHERE id = ?", sb))!.blocked_at, "B's sender stays blocked");
  assert.equal((await run(() => r.unblock.POST(req(a.token, "receiving/unblock", { method: "POST", body: { senderId: sa } })))).status, 200);
  assert.equal((await q.get<{ blocked_at: number | null }>("SELECT blocked_at FROM senders WHERE id = ?", sa))!.blocked_at, null);
});

test("an oversized body reads as empty and gets the route's own 400", async () => {
  const r = await routes();
  const a = await person();
  const res = await run(() => r.receiving.POST(req(a.token, "receiving", { method: "POST", body: JSON.stringify({ rerouteClosed: true, pad: "x".repeat(40_000) }) })));
  assert.equal(res.status, 400);
});

test("Terms not ticked gets 403; the pause cap answers 429 after 20 an hour", async () => {
  const r = await routes();
  const { q, now } = await import("../src/lib/db");
  const id = Number((await q.get<{ id: number }>("INSERT INTO users (email, password_hash, name, first_name, last_name, handle, plan, kind, tz, created_at, email_verified_at) VALUES ('noterms@example.test', 'h', 'No Terms', 'No', 'Terms', 'noterms', 'free', 'dj', 'UTC', ?, ?) RETURNING id", now(), now()))!.id);
  const { issueAppSession } = await import("../src/lib/app-auth");
  const { accessToken } = await issueAppSession(id, "test");
  const blocked = await run(() => r.profile.GET(req(accessToken, "profile")));
  assert.equal(blocked.status, 403);
  assert.equal((await blocked.json()).termsNeeded, true);

  const a = await person();
  const codes: number[] = [];
  for (let i = 0; i < 21; i++) codes.push((await run(() => r.pause.POST(req(a.token, "pause", { method: "POST", body: {} })))).status);
  assert.deepEqual([codes[19], codes[20]], [200, 429]);
});

test("profile text is saved as plain text; joiners stay", async () => {
  const { q } = await import("../src/lib/db");
  const r = await routes();
  const p = await person();
  const res = await run(() =>
    r.profile.POST(
      req(p.token, "profile", {
        method: "POST",
        body: { firstName: "A\u202Eda", lastName: "Men\u200Bsah\u0001", name: "DJ \u0000Ada", kindNote: "n\u2066ote", roleLine: "Sel\u0007ector \u{1F468}\u200D\u{1F469}" },
      }),
    ),
  );
  assert.equal(res.status, 200, await res.clone().text());
  const row = await q.get<{ first_name: string; last_name: string; name: string; kind_note: string; role_line: string }>(
    "SELECT first_name, last_name, name, kind_note, role_line FROM users WHERE id = ?",
    p.id,
  );
  assert.deepEqual(row, { first_name: "Ada", last_name: "Mensah", name: "DJ Ada", kind_note: "note", role_line: "Selector \u{1F468}\u200D\u{1F469}" });
});

test("profile, alerts and link page: a body that can't be read gets 400 or 413 and changes nothing", async () => {
  const { q } = await import("../src/lib/db");
  const { unusable, withBody } = await import("./unreadable-body");
  const a = await person();
  const row = () => q.get("SELECT * FROM users WHERE id = ?", a.id);
  const before = await row();
  for (const route of ["profile", "notifications", "link-page"]) {
    const { POST } = await import(`../src/app/api/v1/settings/${route}/route`);
    for (const [what, body, status] of unusable())
      assert.equal((await run(() => POST(withBody(`http://localhost/api/v1/settings/${route}`, "POST", a.token, body)))).status, status, `${route}: ${what}`);
    assert.deepEqual(await row(), before, route);
  }
});

test("pause: a body that can't be read changes nothing; an empty one still pauses", async () => {
  const { q } = await import("../src/lib/db");
  const { unusable, withBody } = await import("./unreadable-body");
  const r = await routes();
  const a = await person();
  const send = (body: BodyInit | null) => run(() => r.pause.POST(withBody("http://localhost/api/v1/settings/pause", "POST", a.token, body)));
  const row = () => q.get("SELECT paused_at, pause_message, pause_until FROM users WHERE id = ?", a.id);
  const open = await row();
  for (const [what, body, status] of unusable()) {
    assert.equal((await send(body)).status, status, what);
    assert.deepEqual(await row(), open, what);
  }
  assert.equal((await send(JSON.stringify({ message: "Back soon", until: "2099-01-02" }))).status, 200);
  const paused = await row();
  for (const [what, body] of unusable()) {
    await send(body);
    assert.deepEqual(await row(), paused, `${what}: the saved message and date stay`);
  }
  assert.equal((await send(null)).status, 200);
  assert.equal((await (await send(null)).json()).paused, true);
});
