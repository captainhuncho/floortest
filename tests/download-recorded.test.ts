import { test } from "node:test";
import assert from "node:assert/strict";
import { agreeTerms } from "./agree-terms";
import { stubBrowserParts } from "./browser-parts";
import { testDataDir } from "./test-db";
import { inRequest } from "./request-scope";

// The note at the press says the sender is told when the download finishes (owner, 23 Dec). These hold the site to it:
// Downloaded is recorded, and its email queued, only once a track's own file has gone out in full.
process.env.DATA_DIR = testDataDir("ft-download-recorded-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.S3_BUCKET;
delete process.env.RESEND_API_KEY;
delete process.env.VERCEL_ENV;
delete process.env.ADMIN_EMAILS;

stubBrowserParts();

const IP = "203.0.113.97";
/** Large enough that a file always leaves in several pieces. */
const SIZE = 400_000;
type Jar = Map<string, string>;

let n = 0;
async function desk() {
  const { q, now } = await import("../src/lib/db");
  n++;
  const id = Number((await q.get<{ id: number }>(
    "INSERT INTO users (email, password_hash, name, handle, plan, kind, tz, created_at, email_verified_at) VALUES (?, 'h', 'Desk', ?, 'pro', 'dj', 'UTC', ?, ?) RETURNING id",
    `desk${n}@example.test`, `dlrec${n}`, now(), now(),
  ))!.id);
  await agreeTerms(id);
  const jar: Jar = new Map();
  const { createSession } = await import("../src/lib/auth");
  await inRequest(jar, IP, () => createSession(id));
  return { id, jar };
}

async function track(userId: number) {
  const { q, now } = await import("../src/lib/db");
  const { storage } = await import("../src/lib/storage");
  n++;
  const key = `audio/dlrec${n}.wav`;
  await (await storage()).put(key, new Uint8Array(SIZE).fill(n), "audio/wav");
  const sender = Number((await q.get<{ id: number }>("INSERT INTO senders (user_id, email, name, created_at) VALUES (?, ?, 'S', ?) RETURNING id", userId, `sender${n}@example.test`, now()))!.id);
  return Number((await q.get<{ id: number }>(
    `INSERT INTO tracks (user_id, sender_id, title, artist, token, file_key, original_name, mime, size, created_at)
     VALUES (?, ?, ?, 'A', ?, ?, 'u.wav', 'audio/wav', ?, ?) RETURNING id`,
    userId, sender, `T${n}`, `dlrec-token-${n}`, key, SIZE, now() + n,
  ))!.id);
}

/** What the site has recorded for a track, and how many emails wait for its sender. */
async function recorded(id: number) {
  const { q } = await import("../src/lib/db");
  return {
    marked: await q.count("SELECT COUNT(*)::int AS n FROM tracks WHERE id = ? AND downloaded_at IS NOT NULL", id),
    events: await q.count("SELECT COUNT(*)::int AS n FROM events WHERE track_id = ? AND type = 'downloaded'", id),
    emails: await q.count("SELECT COUNT(*)::int AS n FROM outbox WHERE to_email = (SELECT s.email FROM senders s JOIN tracks t ON t.sender_id = s.id WHERE t.id = ?)", id),
  };
}
const NOTHING = { marked: 0, events: 0, emails: 0 };
const TOLD = { marked: 1, events: 1, emails: 1 };

const request = (url: string) => new Request(`http://localhost${url}`, { headers: { "sec-fetch-site": "same-origin" } });
const inside = (jar: Jar, run: () => Promise<void>) => inRequest(jar, IP, run, { dropAfter: true });

const one = async (id: number) => {
  const { GET } = await import("../src/app/api/tracks/[id]/download/route");
  return GET(request(`/api/tracks/${id}/download`), { params: Promise.resolve({ id: String(id) }) });
};
const several = async (ids: number[]) => {
  const { GET } = await import("../src/app/api/export/route");
  return GET(request(`/api/export?ids=${ids.join(",")}&files=1&name=Selected`));
};

test("one track: nothing is recorded at the press or halfway, and the sender is told once the whole file has gone", async () => {
  const { id: user, jar } = await desk();
  const id = await track(user);
  await inside(jar, async () => {
    const res = await one(id);
    assert.equal(res.status, 200);
    const reader = res.body!.getReader();
    let got = (await reader.read()).value!.byteLength;
    assert.ok(got < SIZE, "the file leaves in pieces");
    assert.deepEqual(await recorded(id), NOTHING, "the download has only started");
    for (let part = await reader.read(); !part.done; part = await reader.read()) got += part.value.byteLength;
    assert.equal(got, SIZE);
  });
  assert.deepEqual(await recorded(id), TOLD);
  // Known limit, as before: a sender is told the first time only.
  await inside(jar, async () => void (await (await one(id)).arrayBuffer()));
  assert.deepEqual(await recorded(id), TOLD, "downloading it again tells nobody twice");
});

test("one track: a download that stops partway records nothing", async () => {
  const { id: user, jar } = await desk();
  const id = await track(user);
  await inside(jar, async () => {
    const reader = (await one(id)).body!.getReader();
    await reader.read();
    await reader.cancel();
  });
  assert.deepEqual(await recorded(id), NOTHING);
});

test("several tracks: each sender is told as their own file finishes, so stopping partway tells only the finished ones", async () => {
  const { id: user, jar } = await desk();
  const first = await track(user);
  const second = await track(user);
  await inside(jar, async () => {
    const res = await several([first, second]);
    assert.equal(res.status, 200);
    const reader = res.body!.getReader();
    let got = 0;
    // Past the whole first file and its few header bytes, and well short of the second one's end.
    while (got < SIZE + 10_000) got += (await reader.read()).value!.byteLength;
    assert.ok(got < SIZE * 2, "the second file is still on its way");
    assert.deepEqual(await recorded(first), TOLD);
    assert.deepEqual(await recorded(second), NOTHING);
    await reader.cancel();
  });
  assert.deepEqual(await recorded(second), NOTHING, "it never finished");
});

test("several tracks: a download that finishes tells every sender", async () => {
  const { id: user, jar } = await desk();
  const ids = [await track(user), await track(user)];
  await inside(jar, async () => void (await (await several(ids)).arrayBuffer()));
  for (const id of ids) assert.deepEqual(await recorded(id), TOLD);
});
