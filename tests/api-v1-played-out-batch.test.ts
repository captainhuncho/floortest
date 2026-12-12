import { mock, test } from "node:test";
import assert from "node:assert/strict";
import { testDataDir } from "./test-db";
import { inRequest } from "./request-scope";

// Played out follow-up: who each listed track came from, and marking several at once with one place (website pick-page rules).
process.env.DATA_DIR = testDataDir("ft-api-v1-played-out-batch-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.S3_BUCKET;
delete process.env.SCAN_URL;
delete process.env.RESEND_API_KEY;
delete process.env.VERCEL_ENV;
delete process.env.ADMIN_EMAILS;

async function user(n: number, tools: string | null = null) {
  const { q, now } = await import("../src/lib/db");
  const t = now();
  return Number((await q.get<{ id: number }>(
    "INSERT INTO users (email, password_hash, name, handle, plan, kind, tz, created_at, email_verified_at, tools) VALUES (?, 'h', ?, ?, 'pro', 'dj', 'UTC', ?, ?, ?) RETURNING id",
    `pb${n}@example.test`, `List ${n}`, `pbdesk${n}`, t, t, tools,
  ))!.id);
}

async function senderRow(desk: number, name: string | null = "S") {
  const { q, now } = await import("../src/lib/db");
  return (await q.get<{ id: number }>("INSERT INTO senders (user_id, email, name, created_at) VALUES (?, ?, ?, ?) RETURNING id", desk, `s${desk}-${Math.random()}@send.io`, name ?? "", now()))!.id;
}

async function track(desk: number, { decision = "kept" as string | null, setsOk = 1, sender = 0 } = {}) {
  const { q, now } = await import("../src/lib/db");
  const t = now();
  if (!sender) sender = await senderRow(desk);
  return (await q.get<{ id: number }>(
    "INSERT INTO tracks (user_id, sender_id, token, title, artist, original_name, mime, size, created_at, file_key, decision, decided_at, sets_ok) VALUES (?, ?, ?, 'T', 'A', 't.wav', 'audio/wav', 1, ?, ?, ?, ?, ?) RETURNING id",
    desk, sender, `tok-${desk}-${Math.random()}`, t, `audio/${desk}-${Math.random()}.wav`, decision, decision ? t : null, setsOk,
  ))!.id;
}

const req = (token: string | null, route: string, body?: unknown) =>
  new Request(`http://localhost${route}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
// dropAfter: the usage count runs after the response (next/server after()), which needs the after-context a real request has.
const run = async (fn: () => Promise<Response>) => (await inRequest(new Map(), "203.0.113.63", fn, { dropAfter: true })).answer as Response;

async function signedIn(id: number, tick = true) {
  const { issueAppSession } = await import("../src/lib/app-auth");
  const terms = await import("../src/app/api/v1/terms/route");
  const { accessToken } = await issueAppSession(id, "test");
  if (tick) {
    const state = await (await run(async () => terms.GET(req(accessToken, "/api/v1/terms")))).json();
    await run(async () => terms.POST(req(accessToken, "/api/v1/terms", { tick: true, hash: state.hash })));
  }
  return accessToken;
}

const list = async (token: string | null) => {
  const route = await import("../src/app/api/v1/played-out/route");
  return run(async () => route.GET(req(token, "/api/v1/played-out")));
};
const mark = async (token: string | null, payload: unknown) => {
  const route = await import("../src/app/api/v1/played-out/route");
  return run(async () => route.POST(req(token, "/api/v1/played-out", payload)));
};
// A Monday at noon UTC: the website's Monday question is open.
const MONDAY = Date.UTC(2026, 11, 7, 12);

const outboxFor = async (trackId: number) => {
  const { q } = await import("../src/lib/db");
  return q.all<{ subject: string; body: string }>(
    "SELECT o.subject, o.body FROM outbox o JOIN senders s ON s.email = o.to_email JOIN tracks t ON t.sender_id = s.id WHERE t.id = ?",
    trackId,
  );
};

test("the list names each track's sender only: a per-answer key and the name, never email or handle; a count of senders told", async () => {
  const a = await user(1);
  const token = await signedIn(a);
  const { q } = await import("../src/lib/db");
  const s1 = await senderRow(a, "  Kofi  ");
  const s2 = await senderRow(a, null);
  const t1 = await track(a, { sender: s1 });
  const t2 = await track(a, { sender: s1 });
  const t3 = await track(a, { sender: s2 });
  const fromProjects = await track(a);
  await q.run("UPDATE tracks SET project_track_id = 1 WHERE id = ?", fromProjects);
  await track(a, { setsOk: 0 });
  const j = await (await list(token)).json();
  assert.equal(j.senders, 2);
  const byId = new Map(j.tracks.map((t: { id: number; sender: unknown }) => [t.id, t.sender]));
  const k1 = byId.get(t1) as { key: number; name: string };
  assert.deepEqual(Object.keys(k1).sort(), ["key", "name"]);
  assert.equal(k1.name, "Kofi");
  assert.deepEqual(byId.get(t2), k1);
  const k3 = byId.get(t3) as { key: number; name: string | null };
  assert.equal(k3.name, null);
  assert.notEqual(k3.key, k1.key);
  assert.ok([k1.key, k3.key].every((k) => k === 1 || k === 2));
  assert.equal(byId.get(fromProjects), null);
  assert.ok(!JSON.stringify(j).includes("@send.io"));
});

test("batch: marks listed tracks with one place, one email each; already played out is done with no second email", async () => {
  const a = await user(2);
  const token = await signedIn(a);
  const t1 = await track(a);
  const t2 = await track(a);
  const r = await mark(token, { trackIds: [t1, t2, t1], note: "  Fabric,   Room 1 " });
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { done: [t1, t2], failed: [] });
  assert.equal((await outboxFor(t1)).length, 1);
  assert.match((await outboxFor(t1))[0].body, /Fabric, Room 1/);
  const again = await (await mark(token, { trackIds: [t1] })).json();
  assert.deepEqual(again, { done: [t1], failed: [] });
  assert.equal((await outboxFor(t1)).length, 1);
});

test("batch: two taps at once send exactly one email", async () => {
  const a = await user(3);
  const token = await signedIn(a);
  const t = await track(a);
  const [x, y] = await Promise.all([mark(token, { trackIds: [t] }), mark(token, { trackIds: [t] })]);
  assert.deepEqual(await x.json(), { done: [t], failed: [] });
  assert.deepEqual(await y.json(), { done: [t], failed: [] });
  assert.equal((await outboxFor(t)).length, 1);
});

test("batch: another desk's track and a missing one answer the same not_found and email no one; evaluation-only is named", async () => {
  const a = await user(4);
  const b = await user(5);
  const token = await signedIn(a);
  const theirs = await track(b);
  const evalOnly = await track(a, { setsOk: 0 });
  const undecided = await track(a, { decision: null });
  const j = await (await mark(token, { trackIds: [theirs, 999_999_999, evalOnly, undecided] })).json();
  assert.deepEqual(j, {
    done: [],
    failed: [
      { id: theirs, reason: "not_found" },
      { id: 999_999_999, reason: "not_found" },
      { id: evalOnly, reason: "evaluation_only" },
      { id: undecided, reason: "not_found" },
    ],
  });
  assert.equal((await outboxFor(theirs)).length, 0);
  const { q } = await import("../src/lib/db");
  assert.equal((await q.get<{ p: number | null }>("SELECT played_out_at AS p FROM tracks WHERE id = ?", theirs))?.p ?? null, null);
});

test("batch: the place is plain text in the email, escaped in the designed version", async () => {
  const a = await user(6);
  const token = await signedIn(a);
  const t = await track(a);
  await mark(token, { trackIds: [t], note: '<script>alert(1)</script><img src=x onerror=alert(2)>' });
  const [mail] = await outboxFor(t);
  assert.ok(mail);
  assert.match(mail.body, /<script>alert\(1\)<\/script>/);
  const { emailHtml } = await import("../src/lib/email-html");
  const html = emailHtml(mail.subject, mail.body, { optional: false, reserved: false });
  assert.ok(!html.includes("<script>"));
  assert.ok(!html.includes("<img src=x"));
  assert.match(html, /&lt;script&gt;/);
});

test("batch: anything but 1 to 50 plain positive whole numbers refuses the whole call and marks nothing", async () => {
  const a = await user(7);
  const token = await signedIn(a);
  const t = await track(a);
  const bad = [
    {}, { trackIds: [] }, { trackIds: "1" }, { trackIds: [t, "2"] }, { trackIds: [t, 1.5] }, { trackIds: [t, -1] }, { trackIds: [t, null] },
    { trackIds: [t, 0] }, { trackIds: Array.from({ length: 51 }, (_, i) => i + 1) }, { trackIds: [t], note: 5 },
  ];
  for (const payload of bad) assert.equal((await mark(token, payload)).status, 400, JSON.stringify(payload).slice(0, 60));
  assert.equal((await outboxFor(t)).length, 0);
});

test("batch: signed out 401; a desk without the tool 403", async () => {
  const { q } = await import("../src/lib/db");
  assert.equal((await mark(null, { trackIds: [1] })).status, 401);
  const c = await user(8);
  await q.run("UPDATE users SET kind = 'label', tools = NULL WHERE id = ?", c);
  assert.equal((await mark(await signedIn(c), { trackIds: [1] })).status, 403);
});

test("batch from the list closes this week's Monday question, as the website's pick page does", async () => {
  mock.timers.enable({ apis: ["Date"], now: MONDAY });
  try {
    const { q, now } = await import("../src/lib/db");
    const a = await user(9);
    const token = await signedIn(a);
    const t = await track(a);
    await q.run("UPDATE tracks SET decided_at = ? WHERE id = ?", now() - 2 * 86_400_000, t);
    assert.equal((await (await list(token)).json()).promptOpen, true);
    assert.deepEqual(await (await mark(token, { trackIds: [t] })).json(), { done: [t], failed: [] });
    assert.equal((await q.get<{ w: string }>("SELECT played_out_prompt_week AS w FROM users WHERE id = ?", a))?.w, "2026-12-07");
  } finally {
    mock.timers.reset();
  }
});

test("batch: a copy added from Projects is marked done and emails no one", async () => {
  const { q } = await import("../src/lib/db");
  const a = await user(10);
  const token = await signedIn(a);
  const t = await track(a);
  await q.run("UPDATE tracks SET project_track_id = 1 WHERE id = ?", t);
  assert.deepEqual(await (await mark(token, { trackIds: [t] })).json(), { done: [t], failed: [] });
  assert.ok((await q.get<{ p: number | null }>("SELECT played_out_at AS p FROM tracks WHERE id = ?", t))?.p);
  assert.equal((await outboxFor(t)).length, 0);
});

test("batch: a kept track outside the 14-day list is not_found and stays unmarked", async () => {
  const { q, now } = await import("../src/lib/db");
  const a = await user(11);
  const token = await signedIn(a);
  const old = await track(a);
  await q.run("UPDATE tracks SET decided_at = ? WHERE id = ?", now() - 20 * 86_400_000, old);
  assert.deepEqual(await (await mark(token, { trackIds: [old] })).json(), { done: [], failed: [{ id: old, reason: "not_found" }] });
  assert.equal((await q.get<{ p: number | null }>("SELECT played_out_at AS p FROM tracks WHERE id = ?", old))?.p ?? null, null);
  assert.equal((await outboxFor(old)).length, 0);
});

test("batch: when every id fails, this week's Monday question still closes, as on the website", async () => {
  mock.timers.enable({ apis: ["Date"], now: MONDAY });
  try {
    const { q, now } = await import("../src/lib/db");
    const a = await user(12);
    const token = await signedIn(a);
    const t = await track(a);
    await q.run("UPDATE tracks SET decided_at = ? WHERE id = ?", now() - 2 * 86_400_000, t);
    assert.equal((await (await list(token)).json()).promptOpen, true);
    assert.deepEqual(await (await mark(token, { trackIds: [999_999_998] })).json(), { done: [], failed: [{ id: 999_999_998, reason: "not_found" }] });
    assert.equal((await q.get<{ w: string }>("SELECT played_out_prompt_week AS w FROM users WHERE id = ?", a))?.w, "2026-12-07");
  } finally {
    mock.timers.reset();
  }
});

test("batch: 30 calls an hour per person, then 429", async () => {
  const a = await user(13);
  const token = await signedIn(a);
  for (let i = 0; i < 30; i++) assert.equal((await mark(token, {})).status, 400);
  assert.equal((await mark(token, { trackIds: [1] })).status, 429);
});
