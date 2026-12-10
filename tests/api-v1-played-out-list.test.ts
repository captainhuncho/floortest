import { mock, test } from "node:test";
import assert from "node:assert/strict";
import { testDataDir } from "./test-db";
import { inRequest } from "./request-scope";

// "What did you play?" for the app (board #473): the website's pick list and "None this weekend", own tracks only.
process.env.DATA_DIR = testDataDir("ft-api-v1-played-out-list-");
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
    `pl${n}@example.test`, `List ${n}`, `pldesk${n}`, t, t, tools,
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

const list = async (token: string | null) => {
  const route = await import("../src/app/api/v1/played-out/route");
  return run(async () => route.GET(req(token, "/api/v1/played-out")));
};
const none = async (token: string | null) => {
  const route = await import("../src/app/api/v1/played-out/none/route");
  return run(async () => route.POST(req(token, "/api/v1/played-out/none", {})));
};
const titled = async (id: number, title: string, daysAgo: number) => {
  const { q, now } = await import("../src/lib/db");
  await q.run("UPDATE tracks SET title = ?, decided_at = ? WHERE id = ?", title, now() - daysAgo * 86_400_000, id);
};

// A Monday at noon UTC: the website's Monday question is open.
const MONDAY = Date.UTC(2026, 11, 7, 12);

test("the list: own kept tracks from the last 14 days, evaluation-only held back by name, nobody else's", async () => {
  mock.timers.enable({ apis: ["Date"], now: MONDAY });
  try {
    const a = await user(1);
    const b = await user(2);
    const token = await signedIn(a);
    const recent = await track(a);
    await titled(recent, "Weekend Keeper", 2);
    const older = await track(a);
    await titled(older, "Too Old", 20);
    const evalOnly = await track(a, { setsOk: 0 });
    await titled(evalOnly, "Ask First", 3);
    const notKept = await track(a, { decision: null });
    await titled(notKept, "Undecided", 1);
    const theirs = await track(b);
    await titled(theirs, "Someone Else", 1);
    const r = await list(token);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("cache-control"), "no-store");
    const j = await r.json();
    assert.deepEqual(Object.keys(j).sort(), ["from", "heldBack", "promptOpen", "senders", "to", "tracks"]);
    assert.deepEqual(j.tracks.map((t: { title: string }) => t.title), ["Weekend Keeper"]);
    assert.deepEqual(Object.keys(j.tracks[0]).sort(), ["artist", "bpm", "id", "sender", "title"]);
    assert.deepEqual(j.heldBack, ["Ask First"]);
    assert.equal(j.promptOpen, true);
    assert.equal(j.to - j.from, 14 * 86_400_000);
  } finally {
    mock.timers.reset();
  }
});

test("None this weekend closes the Monday question once; asking again changes nothing", async () => {
  mock.timers.enable({ apis: ["Date"], now: MONDAY });
  try {
    const { q } = await import("../src/lib/db");
    const a = await user(3);
    const token = await signedIn(a);
    await titled(await track(a), "Saturday", 2);
    assert.equal((await (await list(token)).json()).promptOpen, true);
    const first = await none(token);
    assert.equal(first.status, 200);
    assert.deepEqual(await first.json(), { promptOpen: false });
    assert.equal((await q.get<{ w: string }>("SELECT played_out_prompt_week AS w FROM users WHERE id = ?", a))?.w, "2026-12-07");
    assert.equal((await (await list(token)).json()).promptOpen, false);
    assert.deepEqual(await (await none(token)).json(), { promptOpen: false });
    // The track is still there to mark any day.
    assert.equal((await (await list(token)).json()).tracks.length, 1);
  } finally {
    mock.timers.reset();
  }
});

test("signed out gets 401; a desk without the Played out tool gets 403 and nothing changes", async () => {
  const { q } = await import("../src/lib/db");
  assert.equal((await list(null)).status, 401);
  assert.equal((await none(null)).status, 401);
  const c = await user(4);
  await q.run("UPDATE users SET kind = 'label', tools = NULL WHERE id = ?", c);
  const token = await signedIn(c);
  assert.equal((await list(token)).status, 403);
  assert.equal((await none(token)).status, 403);
  assert.equal((await q.get<{ w: string | null }>("SELECT played_out_prompt_week AS w FROM users WHERE id = ?", c))?.w ?? null, null);
});
