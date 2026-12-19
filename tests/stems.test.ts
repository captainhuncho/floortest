import { test } from "node:test";
import assert from "node:assert/strict";
import { testDataDir } from "./test-db";

// A throwaway local database and storage folder for this test only, set before the app's modules load.
process.env.DATA_DIR = testDataDir("ft-stems-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.S3_BUCKET;
delete process.env.SCAN_URL;

/** A small valid 16-bit mono WAV. */
function wav() {
  const n = 8000;
  const b = Buffer.alloc(44 + n * 2);
  b.write("RIFF", 0);
  b.writeUInt32LE(36 + n * 2, 4);
  b.write("WAVE", 8);
  b.write("fmt ", 12);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(8000, 24);
  b.writeUInt32LE(16000, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write("data", 36);
  b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin(i / 10) * 3000), 44 + i * 2);
  return new Uint8Array(b);
}

test("stems: the receipt's request works the same after the track leaves the desk, and the files don't stay", async () => {
  const { q } = await import("../src/lib/db");
  const { storage } = await import("../src/lib/storage");
  const S = await import("../src/lib/stems");
  const store = await storage();
  const t = Date.now();
  const uid = (await q.get<{ id: number }>("INSERT INTO users (email, password_hash, name, handle, plan, tz, created_at, email_verified_at) VALUES ('r@x.io','h','R','r','pro','UTC',?,?) RETURNING id", t, t))!.id;
  await q.run("INSERT INTO feature_switches (feature, plans, users, updated_at) VALUES ('stems', '[]', ?, ?)", JSON.stringify([uid]), t);
  const sender = (await q.get<{ id: number }>("INSERT INTO senders (user_id, email, name, created_at) VALUES (?, 's@x.io', 'S', ?) RETURNING id", uid, t))!.id;
  const track = async (token: string, deleted: number | null) => {
    await q.run(
      "INSERT INTO tracks (user_id, sender_id, title, artist, token, file_key, original_name, mime, size, created_at, stems_requested_at, deleted_at) VALUES (?,?,'T','A',?,'audio/x.wav','x.wav','audio/wav',1,?,?,?)",
      uid, sender, token, t, t, deleted,
    );
    // Since migration 0126 every track has its hash: rows made here get it as the migration gave old ones.
    await q.run("UPDATE tracks SET token_hash = encode(sha256(convert_to(token, 'UTF8')), 'hex') WHERE token_hash IS NULL AND token IS NOT NULL");
  };
  await track("on-desk", null);
  await track("removed", t);

  const send = async (token: string, name: string) => {
    const { uploadId } = await S.startStemUpload(token, name, wav().length, "1.1.1.1");
    const key = (await q.get<{ file_key: string }>("SELECT file_key FROM uploads WHERE id = ?", uploadId))!.file_key;
    await store.put(key, wav(), "audio/wav");
    return S.completeStemUpload(token, uploadId);
  };
  const row = (token: string) => q.get<{ id: number; stems_sent: string | null }>("SELECT id, stems_sent FROM tracks WHERE token = ?", token);

  // Same answer to the sender either way; the receipt lists what they sent.
  assert.equal((await send("on-desk", "drums.wav")).name, "drums.wav");
  assert.equal((await send("removed", "drums.wav")).name, "drums.wav");
  assert.deepEqual(S.stemsSent((await row("on-desk"))!), ["drums.wav"]);
  assert.deepEqual(S.stemsSent((await row("removed"))!), ["drums.wav"]);

  // On the desk the stem is kept; on a removed track it's checked, then thrown away.
  assert.equal((await S.stemsFor((await row("on-desk"))!.id)).length, 1);
  assert.equal((await S.stemsFor((await row("removed"))!.id)).length, 0);
  assert.equal(await q.get("SELECT 1 FROM uploads"), undefined, "no upload left behind");

  // Not audio is refused the same way on both.
  for (const token of ["on-desk", "removed"]) {
    const { uploadId } = await S.startStemUpload(token, "bad.wav", 10, "1.1.1.1");
    const key = (await q.get<{ file_key: string }>("SELECT file_key FROM uploads WHERE id = ?", uploadId))!.file_key;
    await store.put(key, new Uint8Array(10), "audio/wav");
    await assert.rejects(S.completeStemUpload(token, uploadId), (e: Error & { status?: number }) => e.status === 415);
  }
});

test("stems: a broken or missing list reads as nothing sent", async () => {
  const { stemsSent } = await import("../src/lib/stems");
  assert.deepEqual(stemsSent({ stems_sent: null }), []);
  assert.deepEqual(stemsSent({ stems_sent: "not json" }), []);
  assert.deepEqual(stemsSent({ stems_sent: '["a.wav", 3]' }), ["a.wav"]);
});

test("stems: completes sent at the same moment save a stem once, and never past the 24-stem cap", async () => {
  const { q } = await import("../src/lib/db");
  const { storage } = await import("../src/lib/storage");
  const S = await import("../src/lib/stems");
  const store = await storage();
  const t = Date.now();
  const uid = (await q.get<{ id: number }>("INSERT INTO users (email, password_hash, name, handle, plan, tz, created_at, email_verified_at) VALUES ('cap@x.io','h','C','capdesk','pro','UTC',?,?) RETURNING id", t, t))!.id;
  await q.run("INSERT INTO feature_switches (feature, plans, users, updated_at) VALUES ('stems', '[]', ?, ?) ON CONFLICT (feature) DO UPDATE SET users = (feature_switches.users::jsonb || excluded.users::jsonb)::text", JSON.stringify([uid]), t);
  const sender = (await q.get<{ id: number }>("INSERT INTO senders (user_id, email, name, created_at) VALUES (?, 'cs@x.io', 'S', ?) RETURNING id", uid, t))!.id;
  await q.run(
    "INSERT INTO tracks (user_id, sender_id, title, artist, token, file_key, original_name, mime, size, created_at, stems_requested_at) VALUES (?,?,'T','A','cap-track','audio/y.wav','y.wav','audio/wav',1,?,?)",
    uid, sender, t, t,
  );
  // Since migration 0126 every track has its hash: rows made here get it as the migration gave old ones.
  await q.run("UPDATE tracks SET token_hash = encode(sha256(convert_to(token, 'UTF8')), 'hex') WHERE token_hash IS NULL AND token IS NOT NULL");
  const trackId = (await q.get<{ id: number }>("SELECT id FROM tracks WHERE token = 'cap-track'"))!.id;
  const stems = () => q.count("SELECT COUNT(*) AS n FROM stems WHERE track_id = ?", trackId);

  // One upload, completed twice at once: one stem.
  const { uploadId } = await S.startStemUpload("cap-track", "bass.wav", wav().length, "3.3.3.3");
  await store.put((await q.get<{ file_key: string }>("SELECT file_key FROM uploads WHERE id = ?", uploadId))!.file_key, wav(), "audio/wav");
  const twice = await Promise.allSettled([S.completeStemUpload("cap-track", uploadId), S.completeStemUpload("cap-track", uploadId)]);
  assert.equal(twice.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(await stems(), 1);

  // 22 already sent, 5 uploads open at once (started before the count caught up): only 2 more get in.
  await q.run("UPDATE tracks SET stems_sent = ? WHERE id = ?", JSON.stringify(Array.from({ length: 22 }, (_, i) => `s${i}.wav`)), trackId);
  const ids: string[] = [];
  for (let i = 0; i < 5; i++) {
    const id = `open-${i}`;
    const key = `stems/${uid}/${trackId}/open-${i}.wav`;
    await store.put(key, wav(), "audio/wav");
    await q.run("INSERT INTO uploads (id, receiver_id, file_key, ext, size, meta, ip, created_at) VALUES (?,?,?,'.wav',?,?,'3.3.3.3',?)", id, uid, key, wav().length, JSON.stringify({ kind: "stem", trackId, name: `late${i}.wav` }), Date.now());
    ids.push(id);
  }
  await assert.rejects(S.startStemUpload("cap-track", "more.wav", wav().length, "4.4.4.4"), /maximum of 24/, "open uploads count toward the cap");
  const results = await Promise.allSettled(ids.map((id) => S.completeStemUpload("cap-track", id)));
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 2);
  assert.equal(S.stemsSent((await q.get<{ stems_sent: string }>("SELECT stems_sent FROM tracks WHERE id = ?", trackId))!).length, 24);
  assert.equal(await stems(), 3);
});

test("stems: a failure right after sealing leaves the upload pointing at a file that exists", async () => {
  const { q } = await import("../src/lib/db");
  const { storage } = await import("../src/lib/storage");
  const S = await import("../src/lib/stems");
  const { failOnce, DROPPED } = await import("./fail-once");
  const store = await storage();
  const t = Date.now();
  const uid = (await q.get<{ id: number }>("INSERT INTO users (email, password_hash, name, handle, plan, tz, created_at, email_verified_at) VALUES ('seal@x.io','h','C','sealstems','pro','UTC',?,?) RETURNING id", t, t))!.id;
  await q.run("INSERT INTO feature_switches (feature, plans, users, updated_at) VALUES ('stems', '[]', ?, ?) ON CONFLICT (feature) DO UPDATE SET users = (feature_switches.users::jsonb || excluded.users::jsonb)::text", JSON.stringify([uid]), t);
  const sender = (await q.get<{ id: number }>("INSERT INTO senders (user_id, email, name, created_at) VALUES (?, 'ss@x.io', 'S', ?) RETURNING id", uid, t))!.id;
  await q.run(
    "INSERT INTO tracks (user_id, sender_id, title, artist, token, file_key, original_name, mime, size, created_at, stems_requested_at) VALUES (?,?,'T','A','seal-track','audio/z.wav','z.wav','audio/wav',1,?,?)",
    uid, sender, t, t,
  );
  // Since migration 0126 every track has its hash: rows made here get it as the migration gave old ones.
  await q.run("UPDATE tracks SET token_hash = encode(sha256(convert_to(token, 'UTF8')), 'hex') WHERE token_hash IS NULL AND token IS NOT NULL");
  const { uploadId } = await S.startStemUpload("seal-track", "drums.wav", wav().length, "8.8.8.8");
  await store.put((await q.get<{ file_key: string }>("SELECT file_key FROM uploads WHERE id = ?", uploadId))!.file_key, wav(), "audio/wav");

  const restore = failOnce(q as never, /UPDATE uploads SET file_key/);
  try {
    await assert.rejects(S.completeStemUpload("seal-track", uploadId), new RegExp(DROPPED));
  } finally {
    restore();
  }
  const kept = await q.get<{ file_key: string }>("SELECT file_key FROM uploads WHERE id = ?", uploadId);
  assert.ok(kept, "the upload is still there");
  assert.ok(await store.head(kept.file_key), "the file it points at was not deleted");
});

test("stems: a refused stem whose file can't be cleaned up yet keeps its record, and can't be finished again", async () => {
  const { q } = await import("../src/lib/db");
  const { storage } = await import("../src/lib/storage");
  const S = await import("../src/lib/stems");
  const { whileInUseCheckFails } = await import("./fail-in-use");
  const store = await storage();
  const { uploadId } = await S.startStemUpload("on-desk", "kept.wav", 10, "1.1.1.9");
  const at = (await q.get<{ file_key: string }>("SELECT file_key FROM uploads WHERE id = ?", uploadId))!.file_key;
  await store.put(at, new Uint8Array(10).fill(7), "audio/wav");
  await whileInUseCheckFails(() => assert.rejects(S.completeStemUpload("on-desk", uploadId), (e: { status?: number }) => e.status === 415));
  const kept = await q.get<{ file_key: string; meta: string; created_at: number; held_at: number | null; ip: string }>("SELECT file_key, meta, created_at, held_at, ip FROM uploads WHERE id = ?", uploadId);
  assert.ok(kept, "the record stays");
  assert.ok(await store.head(kept.file_key), "and points at the file that's still there");
  assert.deepEqual([kept.meta, Number(kept.created_at), kept.held_at, kept.ip], ['{"kind":"refused"}', 0, null, ""]);
  await assert.rejects(S.completeStemUpload("on-desk", uploadId));
  assert.equal(await q.get("SELECT 1 FROM stems WHERE name = 'kept.wav'"), undefined);
});
