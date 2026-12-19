import { test } from "node:test";
import assert from "node:assert/strict";
import { testDataDir } from "./test-db";
import { inRequest } from "./request-scope";

// "Played out" from the app (Safety design clear, 29 Nov; board #250): the same rules as Prepare's batch, including the
// evaluation-only check, ownership before any other answer, and one email per track however often it's asked.
process.env.DATA_DIR = testDataDir("ft-api-v1-played-out-");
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
    `po${n}@example.test`, `Played ${n}`, `podesk${n}`, t, t, tools,
  ))!.id);
}

async function track(desk: number, { decision = "kept" as string | null, setsOk = 1 } = {}) {
  const { q, now } = await import("../src/lib/db");
  const t = now();
  const sender = (await q.get<{ id: number }>("INSERT INTO senders (user_id, email, name, created_at) VALUES (?, ?, 'S', ?) RETURNING id", desk, `s${desk}-${Math.random()}@send.io`, t))!.id;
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
const run = async (fn: () => Promise<Response>) => (await inRequest(new Map(), "203.0.113.62", fn, { dropAfter: true })).answer as Response;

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

const mark = async (token: string | null, id: string, body: unknown = {}) => {
  const route = await import("../src/app/api/v1/tracks/[id]/played-out/route");
  return run(async () => route.POST(req(token, `/api/v1/tracks/${id}/played-out`, body), { params: Promise.resolve({ id }) } as never));
};

const mails = async (trackId: number) => {
  const { q } = await import("../src/lib/db");
  return q.all<{ subject: string; body: string; optional: number; reserved: number }>(
    "SELECT o.subject, o.body, o.optional, o.reserved FROM outbox o JOIN senders s ON s.email = o.to_email JOIN tracks t ON t.sender_id = s.id WHERE t.id = ?",
    trackId,
  );
};

test("marks a kept track once: one email, one event; asking again answers the same and tells no one twice", async () => {
  const { q } = await import("../src/lib/db");
  const a = await user(1);
  const token = await signedIn(a);
  const id = await track(a);
  const first = await mark(token, String(id), { note: "  Closing   set,  Friday " });
  assert.equal(first.status, 200);
  assert.deepEqual(await first.json(), { playedOut: true });
  const row = await q.get<{ played_out_at: number | null; played_out_note: string }>("SELECT played_out_at, played_out_note FROM tracks WHERE id = ?", id);
  assert.ok(row?.played_out_at);
  assert.equal(row?.played_out_note, "Closing set, Friday");
  assert.equal((await mails(id)).length, 1);

  const again = await mark(token, String(id), { note: "different" });
  assert.equal(again.status, 200);
  assert.deepEqual(await again.json(), { playedOut: true });
  assert.equal((await mails(id)).length, 1, "no second email");
  assert.equal(await q.count("SELECT COUNT(*) AS n FROM events WHERE track_id = ? AND type = 'played_out'", id), 1);
  assert.equal(await q.count("SELECT COUNT(*) AS n FROM account_log WHERE track_id = ? AND action = 'played_out'", id), 1, "one audit line");
  assert.equal((await q.get<{ played_out_note: string }>("SELECT played_out_note FROM tracks WHERE id = ?", id))?.played_out_note, "Closing set, Friday");
});

test("the note is cut to 140, a non-string note is ignored, and HTML in it stays text in the email", async () => {
  const { q } = await import("../src/lib/db");
  const { emailHtml } = await import("../src/lib/email-html");
  const a = await user(2);
  const token = await signedIn(a);

  const long = await track(a);
  assert.equal((await mark(token, String(long), { note: "x".repeat(500) })).status, 200);
  assert.equal((await q.get<{ n: string }>("SELECT played_out_note AS n FROM tracks WHERE id = ?", long))?.n.length, 140);

  const odd = await track(a);
  assert.equal((await mark(token, String(odd), { note: { html: "<b>" } })).status, 200);
  assert.equal((await q.get<{ n: string }>("SELECT played_out_note AS n FROM tracks WHERE id = ?", odd))?.n, "");

  const html = await track(a);
  const payload = `<b>x</b><img src=x onerror=alert(1)>`;
  assert.equal((await mark(token, String(html), { note: payload })).status, 200);
  const [m] = await mails(html);
  assert.ok(m.body.includes(payload), "the text email carries the note as typed");
  const rendered = emailHtml(m.subject, m.body, { optional: !!m.optional, reserved: !!m.reserved });
  assert.ok(!rendered.includes("<img src=x") && !rendered.includes("<b>x</b>"), "no live HTML from the note");
  assert.ok(rendered.includes("&lt;img"), "escaped in the HTML part");
});

test("ownership first: another desk's track, a missing one and bad ids all get the same 404, starting nothing", async () => {
  const a = await user(3);
  const b = await user(4);
  const ta = await signedIn(a);
  const theirsKept = await track(b);
  const theirsPassed = await track(b, { decision: "passed" });
  const theirsEval = await track(b, { setsOk: 0 });
  const answers: string[] = [];
  for (const id of [theirsKept, theirsPassed, theirsEval].map(String).concat(["999999", "1e3", "-1", "01", "abc"])) {
    const res = await mark(ta, id, { note: "n" });
    assert.equal(res.status, 404, `id ${id}`);
    answers.push(await res.text());
  }
  assert.equal(new Set(answers).size, 1);
  for (const id of [theirsKept, theirsPassed, theirsEval]) assert.equal((await mails(id)).length, 0);
});

test("not kept and evaluation-only are refused on your own track, with no email", async () => {
  const a = await user(5);
  const token = await signedIn(a);
  const waiting = await track(a, { decision: null });
  const passed = await track(a, { decision: "passed" });
  const evalOnly = await track(a, { setsOk: 0 });
  for (const id of [waiting, passed, evalOnly]) {
    assert.equal((await mark(token, String(id))).status, 409, `track ${id}`);
    assert.equal((await mails(id)).length, 0);
  }
  assert.match(JSON.stringify(await (await mark(token, String(evalOnly))).json()), /evaluated only/);
});

test("a desk without the Played out tool gets 403; signed out 401; Terms not ticked 403", async () => {
  const off = await user(6, JSON.stringify({ played_out: false }));
  const id = await track(off);
  assert.equal((await mark(await signedIn(off), String(id))).status, 403);
  assert.equal((await mails(id)).length, 0);
  assert.equal((await mark(null, String(id))).status, 401);
  const a = await user(7);
  assert.equal((await mark(await signedIn(a, false), String(await track(a)))).status, 403);
});

test("60 a person an hour, counted before any work", async () => {
  const a = await user(8);
  const token = await signedIn(a);
  for (let i = 0; i < 60; i++) assert.notEqual((await mark(token, "999999")).status, 429, `call ${i + 1}`);
  const id = await track(a);
  assert.equal((await mark(token, String(id))).status, 429);
  assert.equal((await mails(id)).length, 0);
});

test("a body that can't be read marks nothing and emails no one; an empty one still marks the track", async () => {
  const { q } = await import("../src/lib/db");
  const { unusable, withBody } = await import("./unreadable-body");
  const route = await import("../src/app/api/v1/tracks/[id]/played-out/route");
  const me = await user(90);
  const token = await signedIn(me);
  const id = String(await track(me));
  const send = (body: BodyInit | null) => run(async () => route.POST(withBody(`http://localhost/api/v1/tracks/${id}/played-out`, "POST", token, body), { params: Promise.resolve({ id }) } as never));
  const state = async () => ({
    marked: (await q.get<{ played_out_at: number | null }>("SELECT played_out_at FROM tracks WHERE id = ?", Number(id)))!.played_out_at,
    mails: await q.count("SELECT COUNT(*) AS n FROM outbox WHERE user_id = ?", me),
  });
  const before = await state();
  for (const [what, body, status] of unusable()) {
    assert.equal((await send(body)).status, status, what);
    assert.deepEqual(await state(), before, what);
  }
  assert.equal((await send(null)).status, 200);
  const after = await state();
  assert.ok(after.marked);
  assert.equal(after.mails, before.mails + 1);
});
