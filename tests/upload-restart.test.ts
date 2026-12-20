import { test } from "node:test";
import assert from "node:assert/strict";
import { testDataDir } from "./test-db";

// A cut-off upload gives its place back when the same file is sent again (startUpload, startOwnerUpload and
// startLibraryUpload with `replaces`). A throwaway local database and storage folder, set before the app's modules load.
process.env.DATA_DIR = testDataDir("ft-upload-restart-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.S3_BUCKET;
delete process.env.SCAN_URL;
delete process.env.RESEND_API_KEY;

type Group = { release?: { id: string; title: string; artist: string; kind: "ep" | "album" }; batch?: string };
const meta = (email: string, group: Group = {}) => ({
  name: "S", email, title: "T", artist: "A", message: "", releaseStatus: "unsigned", aiUse: "none", mixStatus: "mastered", genre: "House", originalName: "t.wav", emailConfirmed: true, ...group,
});
const own = (more: object = {}) => ({ fileName: "own.wav", size: 1000, title: "Own", artist: "", genre: "", ...more });

async function desk(handle: string, plan = "pro") {
  const { q, USER_COLUMNS } = await import("../src/lib/db");
  const t = Date.now();
  const uid = (await q.get<{ id: number }>("INSERT INTO users (email, password_hash, name, handle, plan, tz, created_at, email_verified_at) VALUES (?,'h','R',?,?,'UTC',?,?) RETURNING id", `${handle}@x.io`, handle, plan, t, t))!.id;
  const col = (await q.get<{ id: number }>("INSERT INTO collections (user_id, name, created_at) VALUES (?, 'Open', ?) RETURNING id", uid, t))!.id;
  await q.run("UPDATE users SET active_collection_id = ? WHERE id = ?", col, uid);
  const row = (await q.get(`SELECT ${USER_COLUMNS} FROM users WHERE id = ?`, uid))! as Record<string, unknown>;
  return { uid, col, user: { ...row, actor_id: uid, role: "owner" } as never };
}

/** A small valid 16-bit mono WAV. */
function wav() {
  const n = 8000;
  const b = Buffer.alloc(44 + n * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + n * 2, 4); b.write("WAVE", 8); b.write("fmt ", 12);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(8000, 24);
  b.writeUInt32LE(16000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin(i / 10) * 3000), 44 + i * 2);
  return new Uint8Array(b);
}

type Row = { file_key: string; created_at: number; meta: string };
const rowOf = async (id: string) => (await import("../src/lib/db")).q.get<Row>("SELECT file_key, created_at, meta FROM uploads WHERE id = ?", id);
const live = async (id: string) => Number((await rowOf(id))?.created_at ?? 0) > 0;
const queued = async (key: string) => (await import("../src/lib/db")).q.get<{ not_before: number | null }>("SELECT not_before FROM storage_deletions WHERE file_key = ?", key);
/** How many sends to this desk count against the sender's daily limit. */
const sends = async (uid: number, email: string) => (await import("../src/lib/db")).q.count("SELECT COUNT(*) AS n FROM rate_events WHERE bucket = 'upload_email' AND key = ?", `${uid}:${email}`);

test("a Projects upload started again takes the cut-off one's place, and its file goes now and after its link has run out", async () => {
  const { q } = await import("../src/lib/db");
  const { startLibraryUpload, libraryUsed, libraryLimit } = await import("../src/lib/library");
  const d = await desk("rslib");
  const limit = await libraryLimit("pro");
  const first = await startLibraryUpload(d.user, own());
  // Every other place is taken, so a second place for the same file would be refused.
  for (let i = 1; i < limit; i++)
    await q.run("INSERT INTO library_tracks (user_id, title, artist, genre, file_key, original_name, mime, size, created_at) VALUES (?,'K','','',?,'k.wav','audio/wav',1,1)", d.uid, `library/${d.uid}/k${i}.wav`);
  await assert.rejects(startLibraryUpload(d.user, own()), /Projects are full/);
  const key = (await rowOf(first.uploadId))!.file_key;

  const again = await startLibraryUpload(d.user, own({ replaces: first.uploadId }));
  assert.equal(await libraryUsed(d.user), limit);
  assert.equal(await rowOf(first.uploadId), undefined, "the cut-off upload is gone");
  assert.ok(Number((await queued(key))?.not_before) > Date.now() + 14 * 60_000, "its file is deleted again once its link has run out");

  // A start that's refused ends nothing.
  await assert.rejects(startLibraryUpload(d.user, own({ fileName: "x.txt", replaces: again.uploadId })), /Only WAV and MP3/);
  await q.run("INSERT INTO library_tracks (user_id, title, artist, genre, file_key, original_name, mime, size, created_at) VALUES (?,'K','','',?,'k.wav','audio/wav',1,1)", d.uid, `library/${d.uid}/over.wav`);
  const kept = (await rowOf(again.uploadId))!.file_key;
  await assert.rejects(startLibraryUpload(d.user, own({ replaces: again.uploadId })), /Projects are full/);
  assert.ok(await live(again.uploadId));
  assert.equal(await queued(kept), undefined, "and no file is touched");
});

test("only a cut-off upload of the same desk, kind and sender can be ended; anything else changes nothing", async () => {
  const { q } = await import("../src/lib/db");
  const { startUpload, startOwnerUpload } = await import("../src/lib/intake");
  const { startLibraryUpload } = await import("../src/lib/library");
  const a = await desk("rsa");
  const b = await desk("rsb");
  const lib = (await startLibraryUpload(a.user, own())).uploadId;
  const send = (await startUpload(a.user, meta("one@x.io"), 1000, "2.0.0.1")).uploadId;
  const col = (await startOwnerUpload(a.user, a.col, own({ rights: true }) as never)).uploadId;
  const keys = await Promise.all([lib, send, col].map(async (id) => (await rowOf(id))!.file_key));

  await startLibraryUpload(b.user, own({ replaces: lib })); // another desk
  await startLibraryUpload(a.user, own({ replaces: send })); // another kind
  await startLibraryUpload(a.user, own({ replaces: col }));
  await startOwnerUpload(a.user, a.col, own({ rights: true, replaces: send }) as never);
  await startUpload(a.user, meta("one@x.io"), 1000, "2.0.0.1", col);
  await startUpload(a.user, meta("one@x.io"), 1000, "2.0.0.1", lib);
  await startUpload(a.user, meta("two@x.io"), 1000, "2.0.0.2", send); // another sender
  for (const odd of ["", "x", `${lib}x`, "A".repeat(32), "' OR 1=1 --", 5, true, null, [lib], { id: lib }]) await startLibraryUpload(a.user, own({ replaces: odd }));

  // Held, being saved now, and over.
  await q.run("UPDATE uploads SET held_at = ? WHERE id = ?", Date.now(), lib);
  await startLibraryUpload(a.user, own({ replaces: lib }));
  await q.run("UPDATE uploads SET held_at = NULL, claimed_at = ? WHERE id = ?", Date.now(), lib);
  await startLibraryUpload(a.user, own({ replaces: lib }));
  for (const id of [lib, send, col]) assert.ok(await live(id));
  for (const key of keys) assert.equal(await queued(key), undefined, "no file is touched");
  await q.run("UPDATE uploads SET claimed_at = NULL, created_at = ? WHERE id = ?", Date.now() - 3 * 3_600_000, lib);
  await startLibraryUpload(a.user, own({ replaces: lib }));
  assert.equal(await queued(keys[0]), undefined);

  // A claim left behind by a crash doesn't protect it, and a collection upload gives its place back too.
  await q.run("UPDATE uploads SET claimed_at = ? WHERE id = ?", Date.now() - 11 * 60_000, col);
  await startOwnerUpload(a.user, a.col, own({ rights: true, replaces: col }) as never);
  assert.ok(!(await live(col)));
  assert.ok(await queued(keys[2]));
});

// The test database has one connection, so starts sent together run one after the other here. This and the last test
// show what each start does after the one before it; they don't prove the row locks on a real Postgres.
test("a second start naming an upload that has already been ended gets no place from it", async () => {
  const { q } = await import("../src/lib/db");
  const { startLibraryUpload, libraryUsed, libraryLimit } = await import("../src/lib/library");
  const d = await desk("rstwice");
  const limit = await libraryLimit("pro");
  const first = (await startLibraryUpload(d.user, own())).uploadId;
  for (let i = 1; i < limit; i++)
    await q.run("INSERT INTO library_tracks (user_id, title, artist, genre, file_key, original_name, mime, size, created_at) VALUES (?,'K','','',?,'k.wav','audio/wav',1,1)", d.uid, `library/${d.uid}/t${i}.wav`);
  const both = await Promise.allSettled([1, 2].map(() => startLibraryUpload(d.user, own({ replaces: first }))));
  assert.deepEqual(both.map((r) => r.status).sort(), ["fulfilled", "rejected"]);
  assert.equal(await libraryUsed(d.user), limit);
});

test("a finish that comes after the upload was started again is told it's over, and makes no track", async () => {
  const { q } = await import("../src/lib/db");
  const { startLibraryUpload, completeLibraryUpload } = await import("../src/lib/library");
  const d = await desk("rslate");
  const first = (await startLibraryUpload(d.user, own())).uploadId;
  await startLibraryUpload(d.user, own({ replaces: first }));
  await assert.rejects(completeLibraryUpload(d.user, first, { duration: null, bpm: null, peaks: null }), (e: { status?: number }) => e.status === 410);
  assert.equal(await q.count("SELECT COUNT(*) AS n FROM library_tracks WHERE user_id = ?", d.uid), 0);
});

test("a send refused after the old one was ended frees its place, and the same file can be sent once the desk is open", async () => {
  const { q } = await import("../src/lib/db");
  const { startUpload } = await import("../src/lib/intake");
  const { capacity } = await import("../src/lib/desk");
  const { setSwitch } = await import("../src/lib/switches");
  const d = await desk("rsrefused");
  /** Sets how many tracks this desk can hold. */
  const places = async (n: number) => q.run("UPDATE users SET bonus_songs = bonus_songs + ? WHERE id = ?", n - (await capacity(d.user)).limit, d.uid);
  const open = () => q.count("SELECT COUNT(*) AS n FROM uploads WHERE receiver_id = ? AND created_at > 0", d.uid);
  const pause = (on: boolean) => setSwitch("uploads_paused", on, d.uid);

  const cases = [
    { email: "full@x.io", close: () => places(0), reopen: () => places(1), says: /isn't accepting new tracks/ },
    { email: "paused@x.io", close: () => pause(true), reopen: () => pause(false), says: /paused for maintenance/ },
  ];
  for (const { email, close, reopen, says } of cases) {
    await places(1);
    const start = (replaces?: string) => startUpload(d.user, meta(email), 1000, "6.0.0.1", replaces);
    const first = (await start()).uploadId;
    const key = (await rowOf(first))!.file_key;
    try {
      await close();
      await assert.rejects(start(first), says);
    } finally {
      await reopen();
    }
    assert.ok(!(await live(first)), "the old one is ended");
    assert.ok(await queued(key), "its file is queued for deletion");
    assert.equal(await open(), 0, "and no new one is left");

    // One place, and it's free: the same file takes it, and nothing else fits after it.
    const again = (await start(first)).uploadId;
    assert.ok(await live(again));
    await assert.rejects(start(), /isn't accepting new tracks/);
    await q.run("DELETE FROM uploads WHERE id = ?", again);
  }
});

test("a send that's held, being saved right now or over isn't ended by a start that names it", async () => {
  const { q } = await import("../src/lib/db");
  const { startUpload } = await import("../src/lib/intake");
  const d = await desk("rssend");
  const start = (replaces?: string) => startUpload(d.user, meta("same@x.io"), 1000, "7.0.0.1", replaces);
  const first = (await start()).uploadId;
  const made = (await rowOf(first))!;
  const states = [
    { held_at: Date.now(), claimed_at: null, created_at: made.created_at },
    { held_at: null, claimed_at: Date.now(), created_at: made.created_at },
    { held_at: null, claimed_at: null, created_at: Date.now() - 3 * 3_600_000 },
  ];
  for (const s of states) {
    await q.run("UPDATE uploads SET held_at = ?, claimed_at = ?, created_at = ? WHERE id = ?", s.held_at, s.claimed_at, s.created_at, first);
    await start(first);
    const row = await q.get<typeof s & { meta: string }>("SELECT held_at, claimed_at, created_at, meta FROM uploads WHERE id = ?", first);
    assert.deepEqual({ ...row }, { ...s, meta: made.meta });
    assert.equal(await queued(made.file_key), undefined, "no file is touched");
  }
});

test("a start naming an upload whose finish has begun leaves it alone, and the finish saves its track", async () => {
  const { q } = await import("../src/lib/db");
  const { storage } = await import("../src/lib/storage");
  const { startUpload, completeUpload } = await import("../src/lib/intake");
  const { startLibraryUpload, completeLibraryUpload } = await import("../src/lib/library");
  const d = await desk("rsfinish");
  const store = await storage();
  const file = wav();
  const analysis = { duration: 1, bpm: null, peaks: null };
  const size = file.length;
  const kinds = [
    { table: "library_tracks", start: (replaces?: string) => startLibraryUpload(d.user, own({ size, replaces })), finish: (id: string) => completeLibraryUpload(d.user, id, analysis) },
    { table: "tracks", start: (replaces?: string) => startUpload(d.user, meta("fin@x.io"), size, "8.0.0.1", replaces), finish: (id: string) => completeUpload(d.user, id, analysis) },
  ];
  for (const { table, start, finish } of kinds) {
    const id = (await start()).uploadId;
    const key = (await rowOf(id))!.file_key;
    await store.put(key, file, "audio/wav");
    // The finish looks for the file right after it has claimed the upload: the new start arrives at that moment.
    const head = store.head;
    let arrived = false;
    store.head = async (k: string) => {
      if (k === key && !arrived) {
        arrived = true;
        await start(id);
        assert.ok(await live(id), "it isn't ended");
        assert.equal(await queued(key), undefined, "no file is touched");
      }
      return head.call(store, k);
    };
    try {
      await finish(id);
    } finally {
      store.head = head;
    }
    assert.ok(arrived);
    assert.equal(await q.count(`SELECT COUNT(*) AS n FROM ${table} WHERE user_id = ?`, d.uid), 1);
  }
});

test("a track sent again in its batch stays one send, up to a fixed number; every start after that counts", async () => {
  const { startUpload, FREE_RESTARTS_PER_TRACK } = await import("../src/lib/intake");
  const { MAX_BATCH_TRACKS, RATE_PER_EMAIL_PER_DAY } = await import("../src/lib/plans");
  const d = await desk("rsloop");
  const batch = "restart-batch-0001";
  const free = FREE_RESTARTS_PER_TRACK * MAX_BATCH_TRACKS;
  const start = (n: number, replaces?: string) => startUpload(d.user, meta("loop@x.io", { batch }), 1000, `3.0.${n % 200}.1`, replaces);
  // Another track of the batch stays open, as in a real send of several.
  await start(0);
  let last = (await start(1)).uploadId;
  assert.equal(await sends(d.uid, "loop@x.io"), 1);
  for (let i = 0; i < free; i++) last = (await start(i, last)).uploadId;
  assert.equal(await sends(d.uid, "loop@x.io"), 1, "the free ones don't count");
  last = (await start(50, last)).uploadId;
  assert.equal(await sends(d.uid, "loop@x.io"), 2, "the next one does");
  await assert.rejects(
    (async () => {
      for (let i = 0; i < RATE_PER_EMAIL_PER_DAY + 1; i++) last = (await start(60 + i, last)).uploadId;
    })(),
    (e: { status?: number }) => e.status === 429,
  );
});

test("a restart is free only for an upload that had passed the send limits, in the same batch", async () => {
  const { q } = await import("../src/lib/db");
  const { startUpload } = await import("../src/lib/intake");
  const d = await desk("rspair");
  const start = (email: string, batch: string | undefined, replaces?: string) => startUpload(d.user, meta(email, batch ? { batch } : {}), 1000, "4.0.0.1", replaces);

  // The first one's check is still running: the second must count, whoever ends up counted for the first.
  const first = (await start("pair@x.io", "pair-batch-000001")).uploadId;
  await q.run("UPDATE uploads SET checked_at = NULL WHERE id = ?", first);
  const before = await sends(d.uid, "pair@x.io");
  await start("pair@x.io", "pair-batch-000001", first);
  assert.equal(await sends(d.uid, "pair@x.io"), before + 1);

  // From another batch, and on its own: each counts, and takes no free one.
  const other = (await start("hop@x.io", "hop-batch-0000001")).uploadId;
  await start("hop@x.io", "hop-batch-0000002");
  await start("hop@x.io", "hop-batch-0000002", other);
  assert.equal(await sends(d.uid, "hop@x.io"), 3);
  const alone = (await start("alone@x.io", undefined)).uploadId;
  await start("alone@x.io", undefined, alone);
  assert.equal(await sends(d.uid, "alone@x.io"), 2);
  assert.equal(await q.count("SELECT COUNT(*) AS n FROM rate_events WHERE bucket = 'upload_restart' AND starts_with(key, ?)", `${d.uid}:`), 0);
});

test("several restarts in a row take no more than the free ones left, and the rest count", async () => {
  const { q } = await import("../src/lib/db");
  const { startUpload } = await import("../src/lib/intake");
  const d = await desk("rsburst");
  const batch = "burst-batch-00001";
  const ids: string[] = [];
  for (let i = 0; i < 3; i++) ids.push((await startUpload(d.user, meta("burst@x.io", { batch }), 1000, `5.0.0.${i}`)).uploadId);
  // Eight of the nine are used up, so three at once can have one between them.
  for (let i = 0; i < 8; i++) await q.run("INSERT INTO rate_events (bucket, key, created_at) VALUES ('upload_restart', ?, ?)", `${d.uid}:batch:${batch}`, Date.now());
  await Promise.all(ids.map((id, i) => startUpload(d.user, meta("burst@x.io", { batch }), 1000, `5.0.1.${i}`, id)));
  assert.equal(await q.count("SELECT COUNT(*) AS n FROM rate_events WHERE bucket = 'upload_restart' AND key = ?", `${d.uid}:batch:${batch}`), 9);
  assert.equal(await sends(d.uid, "burst@x.io"), 3);
});
