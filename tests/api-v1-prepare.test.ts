import { test } from "node:test";
import assert from "node:assert/strict";
import { testDataDir } from "./test-db";
import { inRequest } from "./request-scope";
import { agreeTerms } from "./agree-terms";

// The app's Prepare tab does what the website's Prepare page does: the crate with its Played out
// status, Reply, Start a new batch and Download, with the website's rules, through /api/v1.
process.env.DATA_DIR = testDataDir("ft-api-v1-prepare-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.S3_BUCKET;
delete process.env.RESEND_API_KEY;
delete process.env.VERCEL_ENV;
delete process.env.ADMIN_EMAILS;

let n = 0;
async function person(kind: "dj" | "label" = "dj") {
  const { q, now } = await import("../src/lib/db");
  n++;
  const id = Number((await q.get<{ id: number }>(
    "INSERT INTO users (email, password_hash, name, handle, plan, kind, tz, created_at, email_verified_at) VALUES (?, 'h', ?, ?, 'pro', ?, 'UTC', ?, ?) RETURNING id",
    `prep${n}@example.test`, `Prep ${n}`, `prepdesk${n}`, kind, now(), now(),
  ))!.id);
  await agreeTerms(id);
  const { issueAppSession } = await import("../src/lib/app-auth");
  return { id, token: (await issueAppSession(id, "test")).accessToken };
}

async function kept(userId: number, setsOk = 1) {
  const { q, now } = await import("../src/lib/db");
  n++;
  const sender = Number((await q.get<{ id: number }>("INSERT INTO senders (user_id, email, name, created_at) VALUES (?, ?, 'S', ?) RETURNING id", userId, `s${n}@example.test`, now()))!.id);
  return Number((await q.get<{ id: number }>(
    `INSERT INTO tracks (user_id, sender_id, title, artist, token, file_key, original_name, mime, size, created_at, decision, decided_at, sets_ok)
     VALUES (?, ?, ?, 'A', ?, ?, 'u.wav', 'audio/wav', 1, ?, 'kept', ?, ?) RETURNING id`,
    userId, sender, `t${n}`, `preptok-${n}`, `audio/prep${n}.wav`, now(), now(), setsOk,
  ))!.id);
}

const req = (token: string | null, route: string, body?: unknown) =>
  new Request(`http://localhost${route}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const run = async (fn: () => Promise<Response>) => (await inRequest(new Map(), "203.0.113.61", fn, { dropAfter: true })).answer as Response;
const ctx = (id: number) => ({ params: Promise.resolve({ id: String(id) }) });
/** A Prepare track: the list row (named fields, src/app/dashboard/TrackList.tsx Row) plus the app's extras. */
const TRACK_KEYS = [
  "artist", "audio", "bpm", "canReply", "collection", "createdAt", "cueCount", "decision", "downloaded", "duration", "energy",
  "genre", "hasMessage", "id", "peaks", "played", "playedOut", "playedOutNote", "sender", "setsOk", "title",
];

const routes = async () => ({
  prepare: await import("../src/app/api/v1/prepare/route"),
  clear: await import("../src/app/api/v1/prepare/clear/route"),
  reply: await import("../src/app/api/v1/tracks/[id]/reply/route"),
  download: await import("../src/app/api/v1/tracks/[id]/download/route"),
  downloaded: await import("../src/app/api/v1/tracks/[id]/downloaded/route"),
});


const BAD_IDS = (own: number) => [`0${own}`, `${own}.0`, "1e3", "-1", "abc", "1".repeat(13)];
const ctxRaw = (id: string) => ({ params: Promise.resolve({ id }) });

/** Fills a per-person cap, as if that many calls already happened this hour. */
async function fill(bucket: string, userId: number, count: number) {
  const { q, now } = await import("../src/lib/db");
  for (let i = 0; i < count; i++) await q.run("INSERT INTO rate_events (bucket, key, created_at) VALUES (?,?,?)", bucket, String(userId), now());
}

test("signed out: every Prepare route answers 401", async () => {
  const r = await routes();
  const a = await person();
  const t = await kept(a.id);
  const statuses = [
    (await run(() => r.prepare.GET(req(null, "/api/v1/prepare")))).status,
    (await run(() => r.clear.POST(req(null, "/api/v1/prepare/clear", { confirm: true })))).status,
    (await run(() => r.reply.POST(req(null, "/x", { body: "hi" }), ctx(t)))).status,
    (await run(() => r.download.GET(req(null, "/x"), ctx(t)))).status,
    (await run(() => r.downloaded.POST(req(null, "/x", {}), ctx(t)))).status,
  ];
  assert.deepEqual(statuses, [401, 401, 401, 401, 401]);
});

test("GET /prepare: exact keys, Played out status per track, only the caller's own tracks", async () => {
  const { prepare } = await routes();
  const a = await person();
  const b = await person();
  const ok = await kept(a.id, 1);
  const evalOnly = await kept(a.id, 0);
  const theirs = await kept(b.id);
  const res = await run(() => prepare.GET(req(a.token, "/api/v1/prepare")));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "no-store");
  const data = await res.json();
  assert.deepEqual(Object.keys(data).sort(), ["arts", "canClear", "canMark", "tracks"]);
  const ids = data.tracks.map((t: { id: number }) => t.id).sort();
  assert.deepEqual(ids, [ok, evalOnly].sort(), "B's track never shows");
  assert.ok(!ids.includes(theirs));
  assert.deepEqual(Object.keys(data.tracks[0]).sort(), TRACK_KEYS);
  const byId = new Map(data.tracks.map((t: { id: number }) => [t.id, t]));
  assert.deepEqual(
    [ok, evalOnly].map((id) => {
      const t = byId.get(id) as { playedOut: boolean; playedOutNote: string; setsOk: boolean; canReply: boolean; audio: string };
      return [t.playedOut, t.playedOutNote, t.setsOk, t.canReply, t.audio];
    }),
    [
      [false, "", true, true, `/api/v1/tracks/${ok}/audio`],
      [false, "", false, true, `/api/v1/tracks/${evalOnly}/audio`],
    ],
  );
  assert.deepEqual(data.arts, [], "no bucket in tests, so no signed covers");
  assert.equal(data.canMark, true);
  assert.equal(data.canClear, true);
  const label = await person("label");
  assert.equal((await (await run(() => prepare.GET(req(label.token, "/api/v1/prepare")))).json()).canMark, false);
});

test("bad ids and another account's track get the same 404 on reply, download and downloaded", async () => {
  const r = await routes();
  const a = await person();
  const b = await person();
  const theirs = await kept(b.id);
  const mine = await kept(a.id);
  const answers: string[] = [];
  for (const raw of [String(theirs), String(theirs + 100000), ...BAD_IDS(mine)]) {
    for (const res of [
      await run(() => r.reply.POST(req(a.token, "/x", { body: "hi" }), ctxRaw(raw))),
      await run(() => r.download.GET(req(a.token, "/x"), ctxRaw(raw))),
      await run(() => r.downloaded.POST(req(a.token, "/x", {}), ctxRaw(raw))),
    ]) {
      assert.equal(res.status, 404, raw);
      answers.push(JSON.stringify(await res.json()));
    }
  }
  assert.deepEqual([...new Set(answers)], [JSON.stringify({ error: "Not found" })]);
  const { q } = await import("../src/lib/db");
  assert.equal(await q.count("SELECT COUNT(*) AS n FROM tracks WHERE id = ? AND (downloaded_at IS NOT NULL OR replied_at IS NOT NULL)", theirs), 0);
});

test("clear: needs { confirm: true }, clears only the caller's kept tracks, 429 past 20 an hour", async () => {
  const { q } = await import("../src/lib/db");
  const { clear, prepare } = await routes();
  const a = await person();
  const b = await person();
  await kept(a.id);
  await kept(a.id);
  await kept(b.id);
  assert.equal((await run(() => clear.POST(req(a.token, "/api/v1/prepare/clear", {})))).status, 400);
  assert.equal((await run(() => clear.POST(req(a.token, "/api/v1/prepare/clear", { confirm: "yes" })))).status, 400);
  const res = await run(() => clear.POST(req(a.token, "/api/v1/prepare/clear", { confirm: true })));
  assert.deepEqual(await res.json(), { ok: true, cleared: 2 });
  assert.equal((await (await run(() => prepare.GET(req(a.token, "/api/v1/prepare")))).json()).tracks.length, 0);
  assert.equal(await q.count("SELECT COUNT(*) AS n FROM tracks WHERE user_id = ? AND decision = 'kept'", a.id), 2, "still kept");
  assert.equal(await q.count("SELECT COUNT(*) AS n FROM tracks WHERE user_id = ? AND set_cleared_at IS NULL", b.id), 1, "B's crate untouched");
  assert.equal(await q.count("SELECT COUNT(*) AS n FROM account_log WHERE user_id = ? AND action = 'set_cleared'", a.id), 1);
  await fill("app_prepare_clear", a.id, 20);
  assert.equal((await run(() => clear.POST(req(a.token, "/api/v1/prepare/clear", { confirm: true })))).status, 429);
});

test("reply: sent, repeat, the 8-a-day limit, blocked senders refused, 429 past 30 an hour", async () => {
  const { q, now } = await import("../src/lib/db");
  const { reply } = await routes();
  const a = await person();
  const t = await kept(a.id);
  const send = async (body: unknown, id = t) => (await run(() => reply.POST(req(a.token, "/x", { body }), ctx(id)))).json();
  const first = await send("Thanks");
  assert.deepEqual(Object.keys(first).sort(), ["message", "status"]);
  assert.deepEqual(first, { status: "sent", message: "Reply emailed to S." });
  assert.equal((await send("Thanks")).status, "repeat");
  assert.equal((await send("  ")).status, "refused");
  assert.equal((await send(42)).status, "refused", "not a string: nothing to send");
  for (let i = 0; i < 6; i++) assert.equal((await send(`More ${i}`)).status, "sent");
  // The repeat counts against the limit too (an empty one does not), as on the website: the 9th counted try is refused.
  const limited = await send("One more");
  assert.equal(limited.status, "refused");
  assert.match(limited.message, /8 replies to S today/);

  const blocked = await kept(a.id);
  await q.run("UPDATE senders SET blocked_at = ? WHERE id = (SELECT sender_id FROM tracks WHERE id = ?)", now(), blocked);
  const before = await q.count("SELECT COUNT(*) AS n FROM outbox WHERE user_id = ?", a.id);
  assert.equal((await send("Hello", blocked)).status, "refused");
  assert.equal(await q.count("SELECT COUNT(*) AS n FROM outbox WHERE user_id = ?", a.id), before, "no email to a blocked sender");

  await fill("app_reply", a.id, 30);
  assert.equal((await run(() => reply.POST(req(a.token, "/x", { body: "late" }), ctx(t)))).status, 429);
});

test("reply: markup is sent as text and escaped in the designed email, one email per reply", async () => {
  const { q } = await import("../src/lib/db");
  const { emailHtml } = await import("../src/lib/email-html");
  const { reply } = await routes();
  const a = await person();
  const t = await kept(a.id);
  const payload = `<img src=x onerror="alert(1)"> ${"x".repeat(5000)}`;
  assert.equal((await (await run(() => reply.POST(req(a.token, "/x", { body: payload }), ctx(t)))).json()).status, "sent");
  const mails = await q.all<{ subject: string; body: string }>("SELECT subject, body FROM outbox WHERE user_id = ? ORDER BY id", a.id);
  assert.equal(mails.length, 1);
  assert.ok(mails[0].body.startsWith(`> ${payload.slice(0, 4000)}\n`), "kept as quoted plain text, cut to 4000 like the web");
  assert.ok(!mails[0].body.includes("x".repeat(4001)));
  const html = emailHtml(mails[0].subject, mails[0].body, { optional: false, reserved: false });
  assert.ok(!html.includes("<img src=x"), "no live tag");
  assert.ok(html.includes("&lt;img"), "shown as text");
});

test("download: a signed link only (none without a bucket), marks nothing, 429 past 120 an hour", async () => {
  const { q } = await import("../src/lib/db");
  const { download } = await routes();
  const a = await person();
  const t = await kept(a.id);
  // No bucket in tests: the route can't sign a link, and says so without marking anything.
  const res = await run(() => download.GET(req(a.token, "/x"), ctx(t)));
  assert.equal(res.status, 503);
  assert.deepEqual(Object.keys(await res.json()), ["error"]);
  assert.equal((await q.get<{ at: number | null }>("SELECT downloaded_at AS at FROM tracks WHERE id = ?", t))!.at, null);
  await fill("app_download", a.id, 120);
  assert.equal((await run(() => download.GET(req(a.token, "/x"), ctx(t)))).status, 429);
});

test("downloaded: marks once, emails once, logs once; a repeat answers 200; 429 past 120 an hour", async () => {
  const { q } = await import("../src/lib/db");
  const { downloaded } = await routes();
  const a = await person();
  const t = await kept(a.id);
  for (let i = 0; i < 2; i++) {
    const res = await run(() => downloaded.POST(req(a.token, "/x", {}), ctx(t)));
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true });
  }
  assert.ok((await q.get<{ at: number | null }>("SELECT downloaded_at AS at FROM tracks WHERE id = ?", t))!.at);
  assert.equal(await q.count("SELECT COUNT(*) AS n FROM events WHERE track_id = ? AND type = 'downloaded'", t), 1);
  assert.equal(await q.count("SELECT COUNT(*) AS n FROM account_log WHERE track_id = ? AND action = 'downloaded'", t), 1);
  assert.equal(await q.count("SELECT COUNT(*) AS n FROM outbox WHERE user_id = ?", a.id), 1);
  await fill("app_downloaded", a.id, 120);
  assert.equal((await run(() => downloaded.POST(req(a.token, "/x", {}), ctx(t)))).status, 429);
});

test("GET /prepare: 429 past 600 an hour", async () => {
  const { prepare } = await routes();
  const a = await person();
  await fill("app_prepare", a.id, 600);
  assert.equal((await run(() => prepare.GET(req(a.token, "/api/v1/prepare")))).status, 429);
});
