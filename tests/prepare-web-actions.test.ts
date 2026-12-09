import { test } from "node:test";
import assert from "node:assert/strict";
import { testDataDir } from "./test-db";
import { form, inRequest, type Jar } from "./request-scope";
import { agreeTerms } from "./agree-terms";

// The website's reply box and Start a new batch, run as real server actions after their logic moved to
// src/lib/prepare-actions.ts (shared with the app's /api/v1 routes): the same answers, limits and changes as before.
process.env.DATA_DIR = testDataDir("ft-prepare-web-actions-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.RESEND_API_KEY;
delete process.env.S3_BUCKET;
delete process.env.VERCEL_ENV;

let n = 0;
async function desk() {
  const { q, now } = await import("../src/lib/db");
  n++;
  const id = Number((await q.get<{ id: number }>(
    "INSERT INTO users (email, password_hash, name, handle, plan, kind, tz, created_at, email_verified_at, totp_enabled_at) VALUES (?, 'h', ?, ?, 'pro', 'dj', 'UTC', ?, ?, ?) RETURNING id",
    `pw${n}@example.test`, `Web ${n}`, `pwdesk${n}`, now(), now(), now(),
  ))!.id);
  await agreeTerms(id);
  const { createSession } = await import("../src/lib/auth");
  const jar: Jar = new Map();
  await inRequest(jar, "10.9.0.7", () => createSession(id));
  return { id, jar };
}

async function kept(userId: number) {
  const { q, now } = await import("../src/lib/db");
  n++;
  const sender = Number((await q.get<{ id: number }>("INSERT INTO senders (user_id, email, name, created_at) VALUES (?, ?, 'S', ?) RETURNING id", userId, `pws${n}@example.test`, now()))!.id);
  const id = Number((await q.get<{ id: number }>(
    `INSERT INTO tracks (user_id, sender_id, title, artist, token, file_key, original_name, mime, size, created_at, decision, decided_at, sets_ok)
     VALUES (?, ?, ?, 'A', ?, ?, 'u.wav', 'audio/wav', 1, ?, 'kept', ?, 1) RETURNING id`,
    userId, sender, `pw${n}`, `pwtok-${n}`, `audio/pw${n}.wav`, now(), now(),
  ))!.id);
  return { id, sender };
}

const act = async <T>(jar: Jar, fn: () => Promise<T>) => (await inRequest(jar, "10.9.0.7", fn, { dropAfter: true })).answer as T;

test("web reply: sent, repeat, someone else's sender refused, then the 8-a-day limit", async () => {
  const { q } = await import("../src/lib/db");
  const { replyToSender } = await import("../src/app/dashboard/actions/review");
  const a = await desk();
  const b = await desk();
  const t = await kept(a.id);
  const theirs = await kept(b.id);
  const send = (body: string, sender = t.sender, track: number | null = t.id) => act(a.jar, () => replyToSender(sender, track, form({ body })));
  assert.deepEqual(await send("Thanks"), { status: "sent", message: "Reply emailed to S." });
  assert.equal((await send("Thanks")).status, "repeat");
  assert.deepEqual(await send("", t.sender), { status: "refused", message: "Write a message first." });
  assert.deepEqual(await send("Hi", theirs.sender, null), { status: "refused", message: "Not sent: that sender isn't on this desk." });
  assert.deepEqual(await send("Hi", t.sender, theirs.id), { status: "refused", message: "Not sent: that track isn't on this desk." });
  for (let i = 0; i < 5; i++) assert.equal((await send(`More ${i}`)).status, "sent");
  assert.match((await send("One more")).message, /8 replies to S today/);
  assert.equal(await q.count("SELECT COUNT(*) AS n FROM outbox WHERE user_id = ?", a.id), 6, "one email per sent reply");
  assert.equal(await q.count("SELECT COUNT(*) AS n FROM outbox WHERE user_id = ?", b.id), 0);
});

test("web Start a new batch: clears only the caller's kept tracks and logs the count", async () => {
  const { q } = await import("../src/lib/db");
  const { clearKept } = await import("../src/app/dashboard/actions/review");
  const a = await desk();
  const b = await desk();
  await kept(a.id);
  await kept(a.id);
  await kept(b.id);
  await act(a.jar, () => clearKept());
  assert.equal(await q.count("SELECT COUNT(*) AS n FROM tracks WHERE user_id = ? AND set_cleared_at IS NOT NULL AND decision = 'kept'", a.id), 2);
  assert.equal(await q.count("SELECT COUNT(*) AS n FROM tracks WHERE user_id = ? AND set_cleared_at IS NULL", b.id), 1);
  assert.equal((await q.get<{ d: string }>("SELECT detail AS d FROM account_log WHERE user_id = ? AND action = 'set_cleared'", a.id))!.d, "2 tracks");
});
