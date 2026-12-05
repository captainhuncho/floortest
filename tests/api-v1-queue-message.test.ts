import { test } from "node:test";
import assert from "node:assert/strict";
import { testDataDir } from "./test-db";
import { inRequest } from "./request-scope";

// The sender's note on the app's queue (Safety design clear, 29 Nov): the same note the website's Review panel shows,
// returned as stored text, cut to the send form's 2000 characters by code points, only for the caller's own desk.
process.env.DATA_DIR = testDataDir("ft-api-v1-queue-message-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.S3_BUCKET;
delete process.env.SCAN_URL;
delete process.env.RESEND_API_KEY;
delete process.env.VERCEL_ENV;
delete process.env.ADMIN_EMAILS;

let n = 0;
async function user() {
  const { q, now } = await import("../src/lib/db");
  n++;
  const t = now();
  return Number((await q.get<{ id: number }>(
    "INSERT INTO users (email, password_hash, name, handle, plan, kind, tz, created_at, email_verified_at) VALUES (?, 'h', ?, ?, 'pro', 'dj', 'UTC', ?, ?) RETURNING id",
    `qm${n}@example.test`, `Queue ${n}`, `qmdesk${n}`, t, t,
  ))!.id);
}

async function track(desk: number, title: string, message: string) {
  const { q, now } = await import("../src/lib/db");
  const t = now();
  const sender = (await q.get<{ id: number }>("INSERT INTO senders (user_id, email, name, created_at) VALUES (?, ?, 'Sender', ?) RETURNING id", desk, `s${desk}-${title}@send.io`, t))!.id;
  return Number((await q.get<{ id: number }>(
    "INSERT INTO tracks (user_id, sender_id, token, title, artist, original_name, mime, size, created_at, file_key, message) VALUES (?, ?, ?, ?, 'A', 't.wav', 'audio/wav', 1, ?, ?, ?) RETURNING id",
    desk, sender, `tok-${desk}-${title}-${Math.random()}`, title, t, `audio/${desk}-${Math.random()}.wav`, message,
  ))!.id);
}

const req = (token: string, route: string, body?: unknown) =>
  new Request(`http://localhost${route}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const run = async (fn: () => Promise<Response>) => (await inRequest(new Map(), "203.0.113.81", fn)).answer as Response;

async function signedIn(id: number) {
  const { issueAppSession } = await import("../src/lib/app-auth");
  const terms = await import("../src/app/api/v1/terms/route");
  const { accessToken } = await issueAppSession(id, "test");
  const state = await (await run(async () => terms.GET(req(accessToken, "/api/v1/terms")))).json();
  await run(async () => terms.POST(req(accessToken, "/api/v1/terms", { tick: true, hash: state.hash })));
  return accessToken;
}

type Row = { id: number; title: string; message: string };
const queue = async (token: string) => {
  const route = await import("../src/app/api/v1/queue/route");
  const res = await run(async () => route.GET(req(token, "/api/v1/queue")));
  assert.equal(res.status, 200);
  return (await res.json()).tracks as Row[];
};

test("own track carries the sender's note; '' when there is none; B's tracks never appear; exact keys", async () => {
  const a = await user();
  const b = await user();
  const withNote = await track(a, "With note", "Played it at Fabric last week.\nTry the dub.");
  const without = await track(a, "No note", "");
  await track(b, "B secret", "B's private note");
  const rows = await queue(await signedIn(a));
  assert.deepEqual(rows.map((r) => r.id).sort((x, y) => x - y), [withNote, without].sort((x, y) => x - y));
  assert.equal(rows.find((r) => r.id === withNote)!.message, "Played it at Fabric last week.\nTry the dub.");
  assert.equal(rows.find((r) => r.id === without)!.message, "");
  assert.ok(!JSON.stringify(rows).includes("B's private note"));
  for (const r of rows) assert.deepEqual(Object.keys(r).sort(), ["art", "artist", "audio", "bpm", "collection", "created_at", "duration", "genre", "id", "message", "played", "sender", "setsOk", "title"]);
});

test("played is a yes/no from the listen threshold, never the time", async () => {
  const { q, now } = await import("../src/lib/db");
  const a = await user();
  const heard = await track(a, "Heard", "");
  const fresh = await track(a, "Fresh", "");
  await q.run("UPDATE tracks SET played_at = ? WHERE id = ?", now(), heard);
  const rows = (await queue(await signedIn(a))) as (Row & { played: boolean })[];
  assert.equal(rows.find((r) => r.id === heard)!.played, true);
  assert.equal(rows.find((r) => r.id === fresh)!.played, false);
  assert.ok(!JSON.stringify(rows).includes("played_at"));
});

test("a script or onerror payload comes back byte for byte, as a plain string", async () => {
  const a = await user();
  const payload = `<script>alert(1)</script><img src=x onerror="alert(2)"> [link](javascript:alert(3)) \u0007‮`;
  const id = await track(a, "Payload", payload);
  const row = (await queue(await signedIn(a))).find((r) => r.id === id)!;
  assert.equal(typeof row.message, "string");
  assert.equal(row.message, payload);
});

test("a note longer than 2000 characters is cut at 2000 code points, never inside an emoji", async () => {
  const a = await user();
  const long = "a".repeat(1999) + "🎧🎧🎧";
  const id = await track(a, "Long", long);
  const row = (await queue(await signedIn(a))).find((r) => r.id === id)!;
  assert.equal(Array.from(row.message).length, 2000);
  assert.equal(row.message, "a".repeat(1999) + "🎧", "the last character is a whole emoji");
  assert.ok(!/[\ud800-\udbff]$/.test(row.message), "no lone high surrogate at the end");
});
