import { test } from "node:test";
import assert from "node:assert/strict";
import { agreeTerms } from "./agree-terms";
import { inRequest } from "./request-scope";
import { testDataDir } from "./test-db";

// A throwaway local database and storage folder for this test only, set before the app's modules load.
process.env.DATA_DIR = testDataDir("ft-upload-claim-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.S3_BUCKET;
delete process.env.SCAN_URL;
delete process.env.RESEND_API_KEY;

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

test("the abandoned-upload clean-up leaves an upload that's being saved right now", async () => {
  const { q } = await import("../src/lib/db");
  const { purgeExpired } = await import("../src/lib/retention");
  const t = Date.now();
  const uid = (await q.get<{ id: number }>("INSERT INTO users (email, password_hash, name, handle, plan, tz, created_at, email_verified_at) VALUES ('sweep@x.io','h','Sw','sweepdesk','pro','UTC',?,?) RETURNING id", t, t))!.id;
  const old = t - 3 * 3_600_000;
  await q.run("INSERT INTO uploads (id, receiver_id, file_key, ext, size, meta, ip, created_at, claimed_at) VALUES ('up-saving', ?, 'audio/x/saving.wav', '.wav', 1, '{}', '5.5.5.5', ?, ?)", uid, old, t);
  await q.run("INSERT INTO uploads (id, receiver_id, file_key, ext, size, meta, ip, created_at) VALUES ('up-gone', ?, 'audio/x/gone.wav', '.wav', 1, '{}', '5.5.5.5', ?)", uid, old);
  await purgeExpired({ force: true });
  assert.ok(await q.get("SELECT 1 FROM uploads WHERE id = 'up-saving'"), "its save is still running");
  assert.equal(await q.get("SELECT 1 FROM uploads WHERE id = 'up-gone'"), undefined, "an abandoned one still goes");
  await q.run("DELETE FROM uploads WHERE id = 'up-saving'");
});

test("an upload completed twice at the same moment makes one track", async () => {
  const { q, USER_COLUMNS } = await import("../src/lib/db");
  const { storage } = await import("../src/lib/storage");
  const { completeUpload } = await import("../src/lib/intake");
  const store = await storage();
  const t = Date.now();
  const uid = (await q.get<{ id: number }>("INSERT INTO users (email, password_hash, name, handle, plan, tz, created_at, email_verified_at) VALUES ('own@x.io','h','Own','owndesk','pro','UTC',?,?) RETURNING id", t, t))!.id;
  const col = (await q.get<{ id: number }>("INSERT INTO collections (user_id, name, created_at) VALUES (?, 'Mine', ?) RETURNING id", uid, t))!.id;
  const receiver = (await q.get(`SELECT ${USER_COLUMNS} FROM users WHERE id = ?`, uid))!;
  const file = wav();
  const key = `audio/${uid}/claim-test.wav`;
  await store.put(key, file, "audio/wav");
  const meta = { name: "Own", email: "own@x.io", title: "Twice", artist: "A", message: "", releaseStatus: "unsigned", aiUse: "none", mixStatus: "mastered", genre: "House", originalName: "t.wav", ownerCollectionId: col };
  await q.run("INSERT INTO uploads (id, receiver_id, file_key, ext, size, meta, ip, created_at) VALUES ('up-1', ?, ?, '.wav', ?, ?, '5.5.5.5', ?)", uid, key, file.length, JSON.stringify(meta), t);

  const analysis = { duration: 1, bpm: null, peaks: null };
  const results = await Promise.allSettled([completeUpload(receiver as never, "up-1", analysis), completeUpload(receiver as never, "up-1", analysis), completeUpload(receiver as never, "up-1", analysis)]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1, "one completion goes through");
  assert.ok(results.filter((r) => r.status === "rejected").every((r) => /already being saved|expired|already saved/.test(String((r as PromiseRejectedResult).reason?.message))));
  assert.equal(await q.count("SELECT COUNT(*) AS n FROM tracks WHERE user_id = ? AND title = 'Twice'", uid), 1);
});

test("starts of one batch sent at the same moment can't pass the batch cap or skip the send limits", async () => {
  const { q, USER_COLUMNS } = await import("../src/lib/db");
  const { startUpload } = await import("../src/lib/intake");
  const { MAX_BATCH_TRACKS } = await import("../src/lib/plans");
  const t = Date.now();
  const uid = (await q.get<{ id: number }>("INSERT INTO users (email, password_hash, name, handle, plan, tz, created_at, email_verified_at) VALUES ('rx@x.io','h','Rx','rxdesk','pro','UTC',?,?) RETURNING id", t, t))!.id;
  const col = (await q.get<{ id: number }>("INSERT INTO collections (user_id, name, created_at) VALUES (?, 'Open', ?) RETURNING id", uid, t))!.id;
  await q.run("UPDATE users SET active_collection_id = ? WHERE id = ?", col, uid);
  const receiver = (await q.get(`SELECT ${USER_COLUMNS} FROM users WHERE id = ?`, uid))! as never;
  const meta = (email: string, batch: string) => ({ name: "S", email, title: "T", artist: "A", message: "", releaseStatus: "unsigned", aiUse: "none", mixStatus: "mastered", genre: "House", originalName: "t.wav", emailConfirmed: true, batch });

  const six = await Promise.allSettled(Array.from({ length: 6 }, (_, i) => startUpload(receiver, meta("a@x.io", "batch-a"), 1000, `6.6.6.${i}`)));
  assert.equal(six.filter((r) => r.status === "fulfilled").length, MAX_BATCH_TRACKS, "never more than a batch holds");

  // This sender has used up today's sends to this desk: a new batch started several times at once gets nothing.
  for (let i = 0; i < 5; i++) await q.run("INSERT INTO rate_events (bucket, key, created_at) VALUES ('upload_email', ?, ?)", `${uid}:b@x.io`, t);
  const burst = await Promise.allSettled(Array.from({ length: 3 }, (_, i) => startUpload(receiver, meta("b@x.io", "batch-b"), 1000, `7.7.7.${i}`)));
  assert.equal(burst.filter((r) => r.status === "fulfilled").length, 0, "no start slips through as 'not the first'");
  assert.equal(await q.count("SELECT COUNT(*) AS n FROM uploads WHERE meta::jsonb->>'batch' = 'batch-b'"), 0, "refused reservations are removed");
});

/** A receiver desk and one owner upload of a real WAV, ready to complete (an owner upload sends no emails). */
async function oneUpload(handle: string, uploadId: string) {
  const { q, USER_COLUMNS } = await import("../src/lib/db");
  const { storage } = await import("../src/lib/storage");
  const store = await storage();
  const t = Date.now();
  const uid = (await q.get<{ id: number }>("INSERT INTO users (email, password_hash, name, handle, plan, tz, created_at, email_verified_at) VALUES (?,'h','R',?,'pro','UTC',?,?) RETURNING id", `${handle}@x.io`, handle, t, t))!.id;
  const col = (await q.get<{ id: number }>("INSERT INTO collections (user_id, name, created_at) VALUES (?, 'Open', ?) RETURNING id", uid, t))!.id;
  await q.run("UPDATE users SET active_collection_id = ? WHERE id = ?", col, uid);
  const receiver = (await q.get(`SELECT ${USER_COLUMNS} FROM users WHERE id = ?`, uid))! as never;
  const file = wav();
  const key = `audio/${uid}/${uploadId}.wav`;
  await store.put(key, file, "audio/wav");
  const meta = { name: "S", email: `${uploadId}@sender.io`, title: uploadId, artist: "A", message: "", releaseStatus: "unsigned", aiUse: "none", mixStatus: "mastered", genre: "House", originalName: "t.wav", ownerCollectionId: col };
  await q.run("INSERT INTO uploads (id, receiver_id, file_key, ext, size, meta, ip, created_at) VALUES (?,?,?,'.wav',?,?,'5.5.5.5',?)", uploadId, uid, key, file.length, JSON.stringify(meta), t);
  const row = () => q.get<{ file_key: string; claimed_at: number | null }>("SELECT file_key, claimed_at FROM uploads WHERE id = ?", uploadId);
  return { q, store, uid, receiver, row };
}

test("a dropped database connection while the track is saved keeps the sender's file, and the retry delivers it", async () => {
  const { completeUpload } = await import("../src/lib/intake");
  const { failOnce, DROPPED } = await import("./fail-once");
  const { q, store, uid, receiver, row } = await oneUpload("dropdesk", "up-drop");
  const analysis = { duration: 1, bpm: null, peaks: null };

  const restore = failOnce(q as never, /INSERT INTO tracks/);
  try {
    await assert.rejects(completeUpload(receiver, "up-drop", analysis), new RegExp(DROPPED));
  } finally {
    restore();
  }
  const kept = await row();
  assert.ok(kept, "the upload is still there");
  assert.ok(await store.head(kept.file_key), "and so is its file");
  assert.equal(kept.claimed_at, null, "the claim is let go, so the retry doesn't wait 10 minutes");
  assert.equal(await q.count("SELECT COUNT(*) AS n FROM tracks WHERE user_id = ?", uid), 0);

  const track = await completeUpload(receiver, "up-drop", analysis);
  assert.ok(track.file_key && (await store.head(track.file_key)), "the retry makes the track, with its file");
});

test("a failure right after sealing leaves the upload pointing at a file that exists", async () => {
  const { completeUpload } = await import("../src/lib/intake");
  const { failOnce, DROPPED } = await import("./fail-once");
  const { q, store, uid, receiver, row } = await oneUpload("sealdesk", "up-seal");
  const analysis = { duration: 1, bpm: null, peaks: null };

  const restore = failOnce(q as never, /UPDATE uploads SET file_key/);
  try {
    await assert.rejects(completeUpload(receiver, "up-seal", analysis), new RegExp(DROPPED));
  } finally {
    restore();
  }
  const kept = await row();
  assert.ok(kept, "the upload is still there");
  assert.ok(await store.head(kept.file_key), "the file it points at was not deleted");

  await completeUpload(receiver, "up-seal", analysis);
  assert.equal(await q.count("SELECT COUNT(*) AS n FROM tracks WHERE user_id = ?", uid), 1, "the retry delivers it");
});

/** Runs `fn` just before the first `times` `q.get`s whose SQL matches. Returns a function that puts `q` back. */
function beforeGet(q: { get: (...a: never[]) => Promise<unknown> }, pattern: RegExp, fn: () => unknown, times = 1) {
  const { get } = q;
  let left = times;
  q.get = async (...args: never[]) => {
    if (left > 0 && pattern.test(args[0])) {
      left--;
      await fn();
    }
    return get.apply(q, args);
  };
  return () => {
    q.get = get;
  };
}
const drop = () => {
  throw new Error("Connection terminated unexpectedly");
};
const LOOKUP = /FROM tracks WHERE upload_ref/;
const none = { duration: 1, bpm: null, peaks: null };

test("asking again for a saved track gets that track, even when the first look-up fails", async () => {
  const { completeUpload } = await import("../src/lib/intake");
  const { q, uid, receiver } = await oneUpload("lookdesk", "up-look");
  const first = await completeUpload(receiver, "up-look", none);

  const restore = beforeGet(q as never, LOOKUP, drop);
  try {
    const again = await completeUpload(receiver, "up-look", none);
    assert.deepEqual([again.id, again.token], [first.id, first.token], "the same track and receipt");
  } finally {
    restore();
  }
  assert.equal(await q.count("SELECT COUNT(*) AS n FROM tracks WHERE user_id = ?", uid), 1);
});

test("an ask that another one overtakes just before its claim gets the track, not 'expired'", async () => {
  const { completeUpload } = await import("../src/lib/intake");
  const { q, uid, receiver } = await oneUpload("racedesk", "up-race");
  let first: { id: number; token: string | null } | undefined;

  const restore = beforeGet(q as never, /UPDATE uploads SET claimed_at/, async () => {
    first = await completeUpload(receiver, "up-race", none);
  });
  try {
    const second = await completeUpload(receiver, "up-race", none);
    assert.deepEqual([second.id, second.token], [first?.id, first?.token], "the track the other ask made");
  } finally {
    restore();
  }
  assert.equal(await q.count("SELECT COUNT(*) AS n FROM tracks WHERE user_id = ?", uid), 1);
});

test("the save went through but its answer was lost: the same ask still gets the track", async () => {
  const { completeUpload } = await import("../src/lib/intake");
  const { q, uid, receiver } = await oneUpload("lostdesk", "up-lost");
  const { tx } = q;
  let armed = true;
  q.tx = (async (fn: never) => {
    const done = await (tx as (f: never) => Promise<unknown>).call(q, fn);
    if (armed && (done as { track?: unknown } | undefined)?.track) {
      armed = false;
      drop();
    }
    return done;
  }) as never;
  try {
    assert.equal((await completeUpload(receiver, "up-lost", none)).title, "up-lost");
  } finally {
    q.tx = tx;
  }
  assert.equal(armed, false, "the answer really was lost");
  assert.equal(await q.count("SELECT COUNT(*) AS n FROM tracks WHERE user_id = ?", uid), 1);
});

test("an upload that made no track still fails as before", async () => {
  const { completeUpload } = await import("../src/lib/intake");
  const { q, uid, receiver } = await oneUpload("nonedesk", "up-none");
  await assert.rejects(completeUpload(receiver, "never-started", none), (e: { status?: number }) => e.status === 410);
  const other = await oneUpload("otherdesk", "up-other");
  await completeUpload(other.receiver, "up-other", none);
  await assert.rejects(completeUpload(receiver, "up-other", none), (e: { status?: number }) => e.status === 410, "another desk's upload stays unknown");
  const restore = beforeGet(q as never, LOOKUP, drop);
  try {
    await assert.rejects(completeUpload(receiver, "up-none", none), /terminated/);
  } finally {
    restore();
  }
  assert.equal(await q.count("SELECT COUNT(*) AS n FROM tracks WHERE user_id = ?", uid), 0);
});

test("when the track can't be looked for either, the failure says so, refuses nothing and keeps the file", async () => {
  const { completeUpload, IntakeError, SaveUnknown } = await import("../src/lib/intake");
  const { failOnce, DROPPED } = await import("./fail-once");
  const { q, uid, receiver, row } = await oneUpload("unsuredesk", "up-unsure");
  const restoreTx = failOnce(q as never, /INSERT INTO tracks/);
  // The first look-up, before anything is done, works; the one after the failure doesn't.
  let seen = 0;
  const restore = beforeGet(q as never, LOOKUP, () => void (++seen > 1 && drop()), 2);
  try {
    await assert.rejects(completeUpload(receiver, "up-unsure", none), (e: Error) => e instanceof SaveUnknown && !(e instanceof IntakeError) && (e.cause as Error).message === DROPPED);
  } finally {
    restore();
    restoreTx();
  }
  assert.equal((await row())?.claimed_at, null, "the upload waits, unclaimed");
  await completeUpload(receiver, "up-unsure", none);
  assert.equal(await q.count("SELECT COUNT(*) AS n FROM tracks WHERE user_id = ?", uid), 1, "the retry delivers it");
});

const UNSURE = "We couldn't check whether your track arrived. Look for its Delivered email before you send it again.";
async function askWebsite(handle: string, uploadId: string) {
  const { POST } = await import("../src/app/api/submit/[handle]/complete/route");
  const req = new Request(`http://localhost/api/submit/${handle}/complete`, { method: "POST", body: JSON.stringify({ uploadId }) });
  return (await inRequest(new Map(), "203.0.113.71", () => POST(req, { params: Promise.resolve({ handle }) } as never))).answer as Response;
}

test("website send: it never says nothing was sent when the look-up itself fails", async () => {
  const { q } = await oneUpload("askdesk", "up-ask");
  const token = (await (await askWebsite("askdesk", "up-ask")).json()).token;
  assert.ok(token);
  const restore = beforeGet(q as never, LOOKUP, drop, Infinity);
  try {
    const res = await askWebsite("askdesk", "up-ask");
    assert.equal(res.status, 500);
    assert.deepEqual(await res.json(), { error: UNSURE });
  } finally {
    restore();
  }
  assert.equal((await (await askWebsite("askdesk", "up-ask")).json()).token, token, "asking once more gets the receipt");
});

test("website send: 'expired' isn't said either when the look-up behind it fails", async () => {
  const { completeUpload } = await import("../src/lib/intake");
  const { q, uid, receiver } = await oneUpload("gapdesk", "up-gap");
  let restoreLookup: (() => void) | undefined;
  const restore = beforeGet(q as never, /UPDATE uploads SET claimed_at/, async () => {
    await completeUpload(receiver, "up-gap", none);
    restoreLookup = beforeGet(q as never, LOOKUP, drop);
  });
  try {
    const res = await askWebsite("gapdesk", "up-gap");
    assert.equal(res.status, 500);
    assert.deepEqual(await res.json(), { error: UNSURE });
  } finally {
    restoreLookup?.();
    restore();
  }
  assert.equal(await q.count("SELECT COUNT(*) AS n FROM tracks WHERE user_id = ?", uid), 1);
});

/** Ids and bodies that aren't what the browser or the app sends. */
const ODD_IDS = [{ $ne: null }, { toString: 1 }, { toString: 1, valueOf: 1 }, [["up-old"]], ["up-old"], [[{ toString: 1 }]], 7, true, null].map((uploadId) => ({ uploadId }));
const ODD_BODIES = [null, [], [{ uploadId: "up-old" }], "up-old", 7];

test("website send: only an upload that exists is logged when it can't be finished, and an odd request is never a failure", async () => {
  const { POST } = await import("../src/app/api/submit/[handle]/complete/route");
  const { UPLOAD_TTL } = await import("../src/lib/intake");
  const { q, row } = await oneUpload("logdesk", "up-old");
  const logged = () => q.all<{ kind: string; message: string }>("SELECT kind, message FROM incidents WHERE message LIKE '%@logdesk%' ORDER BY id");
  const send = async (body: string) => {
    const req = new Request("http://localhost/api/submit/logdesk/complete", { method: "POST", body });
    return (await inRequest(new Map(), "203.0.113.73", () => POST(req, { params: Promise.resolve({ handle: "logdesk" }) } as never))).answer as Response;
  };
  const expired = { error: "This upload took too long and expired, so nothing was sent. Send the track again." };
  for (const body of [{ uploadId: "never-made" }, { uploadId: "a\u0000b" }, { uploadId: "x".repeat(5000) }, ...ODD_IDS, {}, ...ODD_BODIES]) {
    const res = await send(JSON.stringify(body));
    assert.equal(res.status, 410, JSON.stringify(body)?.slice(0, 40));
    assert.deepEqual(await res.json(), expired);
  }
  assert.deepEqual(await logged(), []);
  assert.equal((await row())?.claimed_at, null, "the desk's real upload is untouched");

  // A real one that ran out is still logged, so "why didn't my track arrive?" has an answer.
  await q.run("UPDATE uploads SET created_at = ? WHERE id = 'up-old'", Date.now() - UPLOAD_TTL - 60_000);
  const res = await send(JSON.stringify({ uploadId: "up-old" }));
  assert.equal(res.status, 410);
  assert.deepEqual(await res.json(), expired);
  assert.deepEqual(await logged(), [{ kind: "upload_rejected", message: "Upload to @logdesk refused (410)" }]);
});

test("own upload: it never says nothing was added when the look-up itself fails", async () => {
  const { q, uid } = await oneUpload("owndesk2", "up-own");
  const { createSession } = await import("../src/lib/auth");
  const { POST } = await import("../src/app/api/collections/[id]/upload/complete/route");
  const jar = new Map<string, string>();
  await inRequest(jar, "203.0.113.72", () => createSession(uid));
  await agreeTerms(uid);
  const id = String((await q.get<{ id: number }>("SELECT id FROM collections WHERE user_id = ?", uid))!.id);
  const ask = async (body: unknown = { uploadId: "up-own" }) => {
    const req = new Request(`http://localhost/api/collections/${id}/upload/complete`, { method: "POST", body: JSON.stringify(body) });
    return (await inRequest(jar, "203.0.113.72", () => POST(req, { params: Promise.resolve({ id }) } as never), { dropAfter: true })).answer as Response;
  };
  for (const body of [...ODD_IDS, ...ODD_BODIES]) assert.equal((await ask(body)).status, 410, JSON.stringify(body));
  assert.equal(await q.get("SELECT 1 FROM incidents WHERE message LIKE '%@owndesk2%'"), undefined);
  const first = await ask();
  assert.equal(first.status, 200);
  const made = await first.json();
  const restore = beforeGet(q as never, LOOKUP, drop, Infinity);
  try {
    const res = await ask();
    assert.equal(res.status, 500);
    assert.deepEqual(await res.json(), { error: "We couldn't check whether your track was added. Look in the collection before you upload it again." });
    const incident = await q.get<{ detail: string }>("SELECT detail FROM incidents ORDER BY id DESC LIMIT 1");
    assert.match(incident!.detail, /^Connection terminated unexpectedly/, "the first failure is what's recorded");
  } finally {
    restore();
  }
  assert.deepEqual(await (await ask()).json(), made, "asking once more gets the track");
});

test("website send: a failure after the track is saved still answers with the track", async () => {
  const { q } = await oneUpload("webdesk", "up-web");
  const restore = beforeGet(q as never, /SELECT id, email FROM senders/, drop);
  try {
    const res = await askWebsite("webdesk", "up-web");
    assert.equal(res.status, 200);
    assert.ok((await res.json()).token);
  } finally {
    restore();
  }
});

test("discarding files keeps one a track uses, and removes the rest", async () => {
  const { completeUpload } = await import("../src/lib/intake");
  const { discardFiles } = await import("../src/lib/deletion");
  const { q, store, receiver } = await oneUpload("keepdesk", "up-keep");
  const track = await completeUpload(receiver, "up-keep", none);
  const spare = "audio/x/spare.wav";
  await store.put(spare, wav(), "audio/wav");

  await discardFiles([track.file_key, spare], "upload discarded", { linkLive: true });
  assert.ok(await store.head(track.file_key!), "the track keeps its audio");
  assert.equal(await store.head(spare), null);
  const queued = (await q.all<{ file_key: string }>("SELECT file_key FROM storage_deletions")).map((r) => r.file_key);
  assert.ok(!queued.includes(track.file_key!), "and it isn't queued for the nightly clean-up");
  assert.ok(queued.includes(spare));
});

test("discarding files keeps a project track's file and a stem's", async () => {
  const { completeUpload } = await import("../src/lib/intake");
  const { discardFiles } = await import("../src/lib/deletion");
  const { q, uid, store, receiver } = await oneUpload("keepdesk2", "up-keep2");
  const track = await completeUpload(receiver, "up-keep2", none);
  const [project, stem, spare] = ["library/x/kept.wav", "stems/x/kept.wav", "stems/x/spare.wav"];
  for (const key of [project, stem, spare]) await store.put(key, wav(), "audio/wav");
  await q.run("INSERT INTO library_tracks (user_id, title, artist, genre, file_key, original_name, mime, size, created_at) VALUES (?, 'P', 'A', 'House', ?, 'p.wav', 'audio/wav', 1, 1)", uid, project);
  await q.run("INSERT INTO stems (track_id, name, file_key, size, mime, created_at) VALUES (?, 's.wav', ?, 1, 'audio/wav', 1)", track.id, stem);

  await discardFiles([project, stem, spare], "upload discarded", { linkLive: true });
  assert.ok(await store.head(project), "the project track keeps its audio");
  assert.ok(await store.head(stem), "the stem keeps its file");
  assert.equal(await store.head(spare), null);
  const queued = (await q.all<{ file_key: string }>("SELECT file_key FROM storage_deletions")).map((r) => r.file_key);
  assert.deepEqual([project, stem, spare].filter((k) => queued.includes(k)), [spare]);
});

test("when the tracks can't be checked, no file is deleted or queued", async () => {
  const { discardFiles } = await import("../src/lib/deletion");
  const { q, store } = await oneUpload("laterdesk", "up-later");
  const spare = "audio/x/later.wav";
  await store.put(spare, wav(), "audio/wav");
  const { all } = q;
  q.all = (async (...args: never[]) => (/FROM tracks WHERE file_key/.test(args[0]) ? drop() : (all as (...a: never[]) => unknown).apply(q, args))) as never;
  try {
    assert.equal(await discardFiles([spare], "upload discarded"), false);
  } finally {
    q.all = all;
  }
  const told = await q.get<{ detail: string }>("SELECT detail FROM incidents WHERE message = 'Files couldn''t be cleaned up' AND detail LIKE ?", `%${spare}%`);
  assert.ok(told, "an incident names the file");
  assert.equal(await discardFiles([null, undefined], "nothing to do"), true);
  assert.ok(await store.head(spare));
  assert.equal(await q.get("SELECT 1 FROM storage_deletions WHERE file_key = ?", spare), undefined, "the nightly clean-up deletes whatever is queued");
});

test("a refused upload whose file can't be cleaned up yet keeps its record, out of everyone's way, and the sweep finishes it", async () => {
  const { completeUpload, IntakeError } = await import("../src/lib/intake");
  const { scanHeldUploads } = await import("../src/lib/held-uploads");
  const { purgeExpired } = await import("../src/lib/retention");
  const { whileInUseCheckFails } = await import("./fail-in-use");
  const { q, store, receiver, row } = await oneUpload("keepfile", "up-keepfile");
  const none = { duration: null, bpm: null, peaks: null };
  // The right size, but not audio: refused, and its file would go with it.
  const at = (await row())!.file_key;
  await store.put(at, new Uint8Array(wav().length).fill(7), "audio/wav");
  await whileInUseCheckFails(() => assert.rejects(completeUpload(receiver, "up-keepfile", none), (e: Error) => e instanceof IntakeError));
  const kept = await q.get<{ file_key: string; created_at: number; held_at: number | null }>("SELECT file_key, created_at, held_at FROM uploads WHERE id = 'up-keepfile'");
  assert.ok(kept, "the record stays");
  assert.ok(await store.head(kept.file_key), "and points at the file that's still there");
  assert.deepEqual([Number(kept.created_at), kept.held_at], [0, null]);
  await assert.rejects(completeUpload(receiver, "up-keepfile", none), (e: { status?: number }) => e.status === 410, "nobody can finish it");
  assert.deepEqual(await scanHeldUploads(), { delivered: 0, refused: 0, gaveUp: 0, waiting: 0 }, "the scan batch leaves it alone");

  // The claim of the request that refused it has run out by the next sweep.
  await q.run("UPDATE uploads SET claimed_at = 0 WHERE id = 'up-keepfile'");
  (globalThis as { __floortestPurgeAt?: number }).__floortestPurgeAt = undefined;
  await purgeExpired();
  assert.equal(await row(), undefined, "the record goes once its file is queued");
  assert.equal(await store.head(kept.file_key), null);
});

test("a Projects upload refused while files can't be checked keeps its record, marked as expired", async () => {
  const { completeLibraryUpload } = await import("../src/lib/library");
  const { whileInUseCheckFails } = await import("./fail-in-use");
  const { q, store, uid, row } = await oneUpload("keeplib", "up-keep-lib");
  await q.run("UPDATE uploads SET meta = ? WHERE id = 'up-keep-lib'", JSON.stringify({ kind: "library", title: "T", artist: "A", genre: "", originalName: "t.wav", email: "keeplib@x.io", folderId: null }));
  await store.put((await row())!.file_key, new Uint8Array(wav().length).fill(7), "audio/wav");
  await whileInUseCheckFails(() => assert.rejects(completeLibraryUpload({ id: uid }, "up-keep-lib", none)));
  const kept = (await row())!;
  assert.ok(await store.head(kept.file_key), "the record stays and points at the file");
  await assert.rejects(completeLibraryUpload({ id: uid }, "up-keep-lib", none), (e: { status?: number }) => e.status === 410);
});

test("a held upload that ran out while files can't be checked is given up once, and its record stays for the sweep", async () => {
  const { scanHeldUploads } = await import("../src/lib/held-uploads");
  const { HELD_SCANNER_MAX } = await import("../src/lib/intake");
  const { whileInUseCheckFails } = await import("./fail-in-use");
  const { q, store, row } = await oneUpload("keepheld", "up-keep-held");
  const old = Date.now() - HELD_SCANNER_MAX - 60_000;
  await q.run("UPDATE uploads SET created_at = ?, held_at = ?, held_reason = 'scanner' WHERE id = 'up-keep-held'", old, old);
  const mails = () => q.count("SELECT COUNT(*)::int AS n FROM outbox WHERE to_email = 'up-keep-held@sender.io'");
  assert.equal((await whileInUseCheckFails(() => scanHeldUploads())).gaveUp, 1);
  assert.ok(await store.head((await row())!.file_key), "the record stays and points at the file");
  const told = await mails();
  assert.deepEqual(await scanHeldUploads(), { delivered: 0, refused: 0, gaveUp: 0, waiting: 0 });
  assert.equal(await mails(), told, "the sender isn't told twice");
});

test("a sealed copy that couldn't be recorded is named in an incident", async () => {
  const { pointAtSealed } = await import("../src/lib/intake");
  const { q, row } = await oneUpload("sealnote", "up-sealnote");
  const original = (await row())!.file_key;
  const { tx } = q;
  q.tx = (async () => drop()) as never;
  try {
    await assert.rejects(pointAtSealed("up-sealnote", original, "audio/sealed-copy.wav"));
  } finally {
    q.tx = tx;
  }
  assert.equal((await row())!.file_key, original, "the upload still points at its file");
  assert.ok(await q.get("SELECT 1 FROM incidents WHERE message = 'A sealed upload may have no record' AND detail LIKE 'audio/sealed-copy.wav%'"));
});

test("a kept record of a refused track doesn't count when its sender sends it again in the same batch", async () => {
  const { completeUpload, startUpload } = await import("../src/lib/intake");
  const { MAX_UPLOAD_BYTES } = await import("../src/lib/plans");
  const { whileInUseCheckFails } = await import("./fail-in-use");
  const { q, store, uid, receiver, row } = await oneUpload("keepbatch", "up-keep-batch");
  const meta = { name: "S", email: "again@sender.io", title: "T", artist: "A", message: "", releaseStatus: "unsigned", aiUse: "none", mixStatus: "mastered", genre: "House", originalName: "t.wav", emailConfirmed: true, batch: "batch-keep" };
  await q.run("UPDATE uploads SET meta = ?, checked_at = ? WHERE id = 'up-keep-batch'", JSON.stringify(meta), Date.now());
  await store.put((await row())!.file_key, new Uint8Array(wav().length).fill(7), "audio/wav");
  await whileInUseCheckFails(() => assert.rejects(completeUpload(receiver, "up-keep-batch", none)));
  const kept = await q.get<{ meta: string }>("SELECT meta FROM uploads WHERE id = 'up-keep-batch'");
  assert.equal(kept?.meta, '{"kind":"refused"}', "the record stays, without the sender's details");
  // A full-size file fits only if the refused one isn't added to it.
  const again = await startUpload(receiver, meta as never, MAX_UPLOAD_BYTES, "5.5.5.6");
  assert.ok(again.uploadId);
  assert.equal(await q.count("SELECT COUNT(*) AS n FROM uploads WHERE receiver_id = ? AND meta::jsonb->>'batch' = 'batch-keep'", uid), 1);
});

test("a held upload refused while neither its file nor its record can be removed never becomes a track", async () => {
  const { scanHeldUploads } = await import("../src/lib/held-uploads");
  const { q, store, uid, row } = await oneUpload("keepslot", "up-keep-slot");
  const t = Date.now();
  // Held, and the desk is closed: the batch refuses it.
  await q.run("UPDATE uploads SET held_at = ?, held_reason = 'scanner', meta = (meta::jsonb - 'ownerCollectionId')::text WHERE id = 'up-keep-slot'", t - 60_000);
  await q.run("UPDATE users SET paused_at = ? WHERE id = ?", t, uid);
  const file = (await row())!.file_key;
  const { delete: remove } = store;
  store.delete = async () => {
    throw new Error("storage is down");
  };
  // Every try fails: a refusal is cleaned up by the completion and then once more by the batch.
  const { run } = q;
  q.run = (async (...args: never[]) => (/DELETE FROM uploads WHERE id/.test(args[0]) ? drop() : (run as (...a: never[]) => unknown).apply(q, args))) as never;
  try {
    assert.equal((await scanHeldUploads()).refused, 1);
  } finally {
    q.run = run;
    store.delete = remove;
  }
  assert.ok(await store.head(file), "the file is still there, queued for the nightly retry");
  assert.ok(await q.get("SELECT 1 FROM storage_deletions WHERE file_key = ?", file));
  assert.ok(await row(), "and so is the record");
  // The desk opens again: the next run must not save a track on a file that is about to be deleted.
  await q.run("UPDATE users SET paused_at = NULL WHERE id = ?", uid);
  assert.deepEqual(await scanHeldUploads(), { delivered: 0, refused: 0, gaveUp: 0, waiting: 0 });
  assert.equal(await q.count("SELECT COUNT(*) AS n FROM tracks WHERE user_id = ?", uid), 0);
});

test("with the database down altogether, a sealed copy that couldn't be recorded is named in the server's log", async () => {
  const { pointAtSealed } = await import("../src/lib/intake");
  const { getDb } = await import("../src/lib/db/client");
  const { q, row } = await oneUpload("sealdown", "up-sealdown");
  const original = (await row())!.file_key;
  const db = (await getDb()) as unknown as { run: unknown };
  const { tx } = q;
  const { run } = db;
  const { error } = console;
  const logged: string[] = [];
  q.tx = (async () => drop()) as never;
  db.run = async () => drop();
  console.error = (...args: unknown[]) => void logged.push(args.map(String).join(" "));
  try {
    await assert.rejects(pointAtSealed("up-sealdown", original, "audio/unrecorded-copy.wav"));
  } finally {
    q.tx = tx;
    db.run = run;
    console.error = error;
  }
  assert.ok(logged.some((l) => l.includes("audio/unrecorded-copy.wav")), logged.join("\n"));
});

test("cleaning up files never throws, even when storage and the queue fail after it has started", async () => {
  const { discardFiles } = await import("../src/lib/deletion");
  const { failOnce } = await import("./fail-once");
  const { q, store } = await oneUpload("nothrow", "up-nothrow");
  await store.put("audio/nothrow/spare.wav", wav(), "audio/wav");
  const restore = failOnce(q as never, /DELETE FROM storage_deletions/);
  try {
    assert.equal(await discardFiles(["audio/nothrow/spare.wav"], "upload discarded"), true);
  } finally {
    restore();
  }
  assert.ok(await q.get("SELECT 1 FROM storage_deletions WHERE file_key = 'audio/nothrow/spare.wav'"), "still queued for the nightly retry");
});

test("refusing one upload changes nothing on the desk's accepted tracks or waiting uploads, and the sweep finishes only the refused one", async () => {
  const { completeUpload } = await import("../src/lib/intake");
  const { purgeExpired } = await import("../src/lib/retention");
  const { whileInUseCheckFails } = await import("./fail-in-use");
  const { q, store, uid, receiver, row } = await oneUpload("keepothers", "up-refused");
  const t = Date.now();
  const { meta } = (await q.get<{ meta: string }>("SELECT meta FROM uploads WHERE id = 'up-refused'"))!;
  for (const id of ["up-accepted", "up-waiting", "up-open"]) {
    await store.put(`audio/${uid}/${id}.wav`, wav(), "audio/wav");
    await q.run("INSERT INTO uploads (id, receiver_id, file_key, ext, size, meta, ip, created_at, held_at, held_reason) VALUES (?,?,?,'.wav',?,?,'5.5.5.5',?,?,?)",
      id, uid, `audio/${uid}/${id}.wav`, wav().length, JSON.stringify({ ...JSON.parse(meta), title: id }), t, id === "up-waiting" ? t : null, id === "up-waiting" ? "scanner" : null);
  }
  await completeUpload(receiver, "up-accepted", none);
  const others = async () => ({
    uploads: await q.all("SELECT * FROM uploads WHERE receiver_id = ? AND id <> 'up-refused' ORDER BY id", uid),
    tracks: await q.all("SELECT t.id, t.title, t.artist, t.message, t.genre, t.file_key, t.original_name, s.name, s.email FROM tracks t LEFT JOIN senders s ON s.id = t.sender_id WHERE t.user_id = ?", uid),
  });
  const before = await others();
  assert.deepEqual([before.uploads.length, before.tracks.length], [2, 1]);

  await store.put((await row())!.file_key, new Uint8Array(wav().length).fill(7), "audio/wav");
  await whileInUseCheckFails(() => assert.rejects(completeUpload(receiver, "up-refused", none)));
  assert.equal((await q.get<{ meta: string }>("SELECT meta FROM uploads WHERE id = 'up-refused'"))?.meta, '{"kind":"refused"}');
  assert.deepEqual(await others(), before);

  const { file_key: file } = (await row())!;
  await q.run("UPDATE uploads SET claimed_at = 0 WHERE id = 'up-refused'");
  await purgeExpired({ force: true });
  assert.equal(await row(), undefined, "the sweep finishes the blanked record");
  assert.equal(await store.head(file), null, "and its file");
  assert.deepEqual(await others(), before);
});

test("with the database down altogether, files that couldn't be cleaned up are named in the server's log", async () => {
  const { discardFiles } = await import("../src/lib/deletion");
  const { getDb } = await import("../src/lib/db/client");
  const { whileInUseCheckFails } = await import("./fail-in-use");
  const db = (await getDb()) as unknown as { run: unknown };
  const { run } = db;
  const { error } = console;
  const logged: string[] = [];
  db.run = async () => drop();
  console.error = (...args: unknown[]) => void logged.push(args.map(String).join(" "));
  try {
    assert.equal(await whileInUseCheckFails(() => discardFiles(["covers/unnamed-file.webp"], "cover replaced")), false);
  } finally {
    db.run = run;
    console.error = error;
  }
  assert.ok(logged.some((l) => l.includes("covers/unnamed-file.webp")), logged.join("\n"));
});
