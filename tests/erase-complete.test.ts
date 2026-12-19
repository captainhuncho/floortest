import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { testDataDir } from "./test-db";

// A throwaway local database and storage folder for this test only, set before the app's modules load.
process.env.DATA_DIR = testDataDir("ft-erase-complete-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.RESEND_API_KEY;
delete process.env.S3_BUCKET;

const t = Date.now();

async function desk(handle: string) {
  const { q } = await import("../src/lib/db");
  return (await q.get<{ id: number }>(
    "INSERT INTO users (email, password_hash, name, handle, plan, tz, created_at, email_verified_at) VALUES (?, 'h', 'R', ?, 'pro', 'UTC', ?, ?) RETURNING id",
    `${handle}@erase.io`, handle, t, t,
  ))!.id;
}

async function collection(userId: number, name: string, artKey: string | null) {
  const { q } = await import("../src/lib/db");
  return (await q.get<{ id: number }>("INSERT INTO collections (user_id, name, art_key, created_at) VALUES (?, ?, ?, ?) RETURNING id", userId, name, artKey, t))!.id;
}

async function stored(key: string) {
  const { storage, localStoragePath } = await import("../src/lib/storage");
  await (await storage()).put(key, new Uint8Array([1, 2, 3]), "image/webp");
  return () => fs.existsSync(localStoragePath(key));
}

// Batch C, 28 Oct: collection artwork stayed in storage after its collection or account was deleted.
test("deleting a collection deletes its artwork; its tracks stay, unsorted, and the link moves on", async () => {
  const { q } = await import("../src/lib/db");
  const { removeCollection } = await import("../src/lib/deletion");
  const uid = await desk("erasecoll");
  const keep = await collection(uid, "Keep", null);
  const gone = await collection(uid, "Gone", "collection-art/gone-a.webp");
  await q.run("UPDATE users SET active_collection_id = ? WHERE id = ?", gone, uid);
  const s = (await q.get<{ id: number }>("INSERT INTO senders (user_id, email, name, created_at) VALUES (?, 's@erase.io', 'S', ?) RETURNING id", uid, t))!.id;
  await q.run(
    "INSERT INTO tracks (user_id, sender_id, collection_id, title, artist, token, file_key, original_name, mime, size, created_at) VALUES (?,?,?,'T','A','tok-erasecoll','audio/e.wav','e.wav','audio/wav',1,?)",
    uid, s, gone, t,
  );
  const artThere = await stored("collection-art/gone-a.webp");
  assert.ok(artThere());

  await removeCollection(uid, gone);
  assert.equal(artThere(), false, "the artwork file is gone");
  assert.equal(await q.count("SELECT COUNT(*) AS n FROM collections WHERE id = ?", gone), 0);
  assert.equal(await q.count("SELECT COUNT(*) AS n FROM tracks WHERE user_id = ? AND collection_id IS NULL", uid), 1, "the track is kept, unsorted");
  assert.equal((await q.get<{ c: number }>("SELECT active_collection_id AS c FROM users WHERE id = ?", uid))!.c, keep);
  assert.equal(await q.count("SELECT COUNT(*) AS n FROM storage_deletions"), 0, "nothing left waiting");
});

test("deleting an account deletes every collection's artwork too", async () => {
  const { q } = await import("../src/lib/db");
  const { accountKeys } = await import("../src/lib/deletion");
  const { purgeAccount } = await import("../src/lib/privacy");
  const uid = await desk("eraseacct");
  await collection(uid, "One", "collection-art/one-a.webp");
  await collection(uid, "Two", null);
  assert.ok((await accountKeys(q, uid)).includes("collection-art/one-a.webp"));
  const artThere = await stored("collection-art/one-a.webp");
  await purgeAccount(uid);
  assert.equal(artThere(), false);
});

// Batch C, 28 Oct: erasing a sender left their queued emails and newsletter entry behind.
test("erasing a sender leaves nothing with their address: emails, newsletter, waitlist, messages, reopen alerts", async () => {
  const { q } = await import("../src/lib/db");
  const { dataFor, eraseSender } = await import("../src/lib/privacy");
  const uid = await desk("erasesnd");
  const e = "gone@erase.io";
  await q.run("INSERT INTO senders (user_id, email, name, created_at) VALUES (?, ?, 'Gone', ?)", uid, e, t);
  await q.run("INSERT INTO outbox (user_id, to_email, subject, body, status, audience, created_at) VALUES (?, ?, 'Receipt', 'b', 'sent', 'sender', ?)", uid, "Gone@Erase.io", t);
  await q.run("INSERT INTO outbox (user_id, to_email, subject, body, status, audience, created_at) VALUES (?, ?, 'Reopened', 'b', 'queued', 'sender', ?)", uid, e, t);
  await q.run("INSERT INTO outbox (user_id, to_email, subject, body, status, audience, created_at) VALUES (?, 'keep@erase.io', 'Other', 'b', 'sent', 'sender', ?)", uid, t);
  await q.run("INSERT INTO newsletter_subscribers (email, token, created_at) VALUES (?, 'nl-tok-gone', ?)", e, t);
  await q.run("INSERT INTO waitlist (email, created_at) VALUES (?, ?)", e, t);
  await q.run("INSERT INTO reopen_alerts (user_id, email, created_at) VALUES (?, ?, ?)", uid, e, t);

  const before = await dataFor(e);
  assert.ok((before as { newsletter?: unknown }).newsletter, "the export shows the newsletter entry");
  await eraseSender(e);

  const left = async (sql: string) => q.count(sql, e);
  assert.equal(await left("SELECT COUNT(*) AS n FROM outbox WHERE lower(to_email) = ?"), 0, "queued and sent emails");
  assert.equal(await left("SELECT COUNT(*) AS n FROM newsletter_subscribers WHERE lower(email) = ?"), 0);
  assert.equal(await left("SELECT COUNT(*) AS n FROM waitlist WHERE lower(email) = ?"), 0);
  assert.equal(await left("SELECT COUNT(*) AS n FROM reopen_alerts WHERE lower(email) = ?"), 0);
  assert.equal(await left("SELECT COUNT(*) AS n FROM senders WHERE lower(email) = ?"), 0);
  assert.equal(await q.count("SELECT COUNT(*) AS n FROM outbox WHERE to_email = 'keep@erase.io'"), 1, "other people's emails stay");
});

/** An upload that isn't a track yet, with its file in storage. */
async function upload(id: string, receiver: number, meta: object | string, held = false) {
  const { q } = await import("../src/lib/db");
  const key = `audio/${receiver}/${id}.wav`;
  const there = await stored(key);
  await q.run(
    "INSERT INTO uploads (id, receiver_id, file_key, ext, size, meta, ip, created_at, held_at, held_reason) VALUES (?, ?, ?, '.wav', 3, ?, 'x', ?, ?, ?)",
    id, receiver, key, typeof meta === "string" ? meta : JSON.stringify(meta), Date.now(), held ? Date.now() : null, held ? "scanner" : null,
  );
  return there;
}

async function sentTrack(receiver: number, email: string, token: string, accountId: number | null = null) {
  const { q } = await import("../src/lib/db");
  const s = (await q.get<{ id: number }>("INSERT INTO senders (user_id, email, name, account_id, created_at) VALUES (?, ?, 'S', ?, ?) RETURNING id", receiver, email, accountId, t))!.id;
  const there = await stored(`audio/${token}.wav`);
  const id = (await q.get<{ id: number }>(
    "INSERT INTO tracks (user_id, sender_id, title, artist, token, file_key, original_name, mime, size, created_at) VALUES (?,?,?,'A',?,?,'t.wav','audio/wav',1,?) RETURNING id",
    receiver, s, token, token, `audio/${token}.wav`, t,
  ))!.id;
  return { id: Number(id), there };
}

/** The desks locked while `run` works. */
async function desksLocked(run: () => Promise<unknown>) {
  const { q } = await import("../src/lib/db");
  const { tx } = q;
  const locked: number[] = [];
  q.tx = ((fn: (db: typeof q) => Promise<unknown>) =>
    tx.call(q, (async (db: typeof q) => {
      const { get } = db;
      db.get = (async (sql: string, ...args: unknown[]) => {
        if (/FROM users .*FOR NO KEY UPDATE/.test(sql)) locked.push(Number(args[0]));
        return get.call(db, sql, ...args);
      }) as never;
      return fn(db);
    }) as never)) as never;
  try {
    await run();
  } finally {
    q.tx = tx;
  }
  return locked;
}

test("erasing a sender leaves their own desk as it was: the tracks and uploads they added to it stay", async () => {
  const { q } = await import("../src/lib/db");
  const { eraseSender, unfinishedUploads } = await import("../src/lib/privacy");
  const own = await desk("ownerdesk");
  const other = await desk("otherdesk");
  const e = "ownerdesk@erase.io";
  const kept = await sentTrack(own, e, "own-added", own);
  const sent = await sentTrack(other, e, "own-sent");
  // Added under an address the account has changed since: still the account's own.
  const before = await sentTrack(own, "older@erase.io", "own-older", own);
  const added = await upload("own-up", own, { email: e, title: "T", ownerCollectionId: 1, accountId: own }, true);
  const project = await upload("own-project", own, { kind: "library", email: e, title: "T" }, true);
  // Sent through their own public link, signed out, and signed in under an address they had before.
  const self = await upload("own-link", own, { email: e, title: "T" }, true);
  const selfBefore = await upload("own-linkold", own, { email: "older@erase.io", title: "T", accountId: own });

  assert.deepEqual(await desksLocked(() => eraseSender(e)), [other], "their own desk isn't locked: nothing there is touched");
  assert.deepEqual(await desksLocked(() => eraseSender("older@erase.io")), []);
  assert.deepEqual((await q.all<{ title: string }>("SELECT title FROM tracks WHERE user_id IN (?, ?) ORDER BY title", own, other)).map((r) => r.title), ["own-added", "own-older"]);
  assert.deepEqual([kept.there(), before.there(), sent.there(), added(), project(), self(), selfBefore()], [true, true, false, true, true, true, true]);
  assert.equal(await q.count("SELECT COUNT(*) AS n FROM uploads WHERE id IN ('own-up', 'own-project', 'own-link', 'own-linkold')"), 4);
  assert.equal(await unfinishedUploads(e), 0, "and they aren't counted as a sender's");
});

test("erasing a sender removes the uploads they haven't finished, on every desk, and nobody else's", async () => {
  const { q } = await import("../src/lib/db");
  const { eraseSender, unfinishedUploads } = await import("../src/lib/privacy");
  const a = await desk("unfina");
  const b = await desk("unfinb");
  const e = "leaving@erase.io";
  const track = await sentTrack(a, e, "unfin-sent");
  const others = await sentTrack(a, "staying@erase.io", "unfin-stays");
  const gone = [
    await upload("uf-held", a, { email: e, title: "T" }, true),
    await upload("uf-open", b, { email: "Leaving@Erase.io", title: "T" }),
    await upload("uf-stem", a, { kind: "stem", trackId: track.id, name: "s.wav" }, true),
    await upload("uf-art", a, { kind: "track_art", trackId: track.id }),
  ];
  const stays = [
    await upload("uf-other", a, { email: "staying@erase.io", title: "T", message: `sent with ${e}` }, true),
    await upload("uf-longer", a, { email: `x${e}`, title: "T" }, true),
    await upload("uf-otherstem", a, { kind: "stem", trackId: others.id, name: "s.wav" }, true),
    // Details nobody can read never stop an erase.
    await upload("uf-broken", a, `{"email":"${e}`, true),
  ];
  assert.equal(await unfinishedUploads(" Leaving@Erase.io "), 4);

  const r = await eraseSender(e);
  assert.deepEqual([r.senders, r.uploads], [1, 4]);
  assert.deepEqual((await q.all<{ id: string }>("SELECT id FROM uploads WHERE id LIKE 'uf-%' ORDER BY id")).map((u) => u.id), ["uf-broken", "uf-longer", "uf-other", "uf-otherstem"]);
  assert.deepEqual([...gone, track.there].map((there) => there()), [false, false, false, false, false]);
  assert.deepEqual([...stays, others.there].map((there) => there()), [true, true, true, true, true]);
  assert.equal(await unfinishedUploads(e), 0);

  // Put back through the upload link that was still open: deleted again once the link has run out.
  const back = await stored(`audio/${b}/uf-open.wav`);
  const { drainNow } = await import("../src/lib/deletion");
  await drainNow();
  assert.equal(back(), true, "not due yet");
  await q.run("UPDATE storage_deletions SET not_before = ? WHERE reason = 'sender erased'", Date.now() - 1);
  await drainNow();
  assert.equal(back(), false);
  assert.equal(await q.count("SELECT COUNT(*) AS n FROM storage_deletions"), 0);

  // A second time there's nothing left to do.
  assert.deepEqual(await eraseSender(e), { senders: 0, files: 0, uploads: 0 });
});

test("a file that can't be deleted while a sender is erased stays queued, and the next clean-up removes it", async () => {
  const { q } = await import("../src/lib/db");
  const { storage } = await import("../src/lib/storage");
  const { drainNow } = await import("../src/lib/deletion");
  const { eraseSender } = await import("../src/lib/privacy");
  const uid = await desk("erasestuck");
  const there = await upload("es-1", uid, { email: "stuck@erase.io", title: "T" }, true);
  const store = await storage();
  const remove = store.delete;
  store.delete = async () => {
    throw new Error("storage is down");
  };
  try {
    await eraseSender("stuck@erase.io");
  } finally {
    store.delete = remove;
  }
  assert.equal(await q.count("SELECT COUNT(*) AS n FROM uploads WHERE id = 'es-1'"), 0);
  assert.equal(there(), true);
  const queued = await q.get<{ attempts: number }>("SELECT attempts FROM storage_deletions WHERE file_key = ?", `audio/${uid}/es-1.wav`);
  assert.ok(queued && Number(queued.attempts) > 0, "the failed try is counted: staff are told after five");
  await drainNow();
  assert.equal(there(), false);
});

test("a save that seals its file after the upload has gone leaves no copy behind", async () => {
  const { q } = await import("../src/lib/db");
  const { pointAtSealed, UnknownUpload } = await import("../src/lib/intake");
  const original = await stored("audio/late/original.wav");
  const sealed = await stored("audio/late/sealed.wav");
  await assert.rejects(pointAtSealed("no-such-upload", "audio/late/original.wav", "audio/late/sealed.wav"), (e: unknown) => e instanceof UnknownUpload);
  assert.deepEqual([original(), sealed()], [false, false]);
  await q.run("DELETE FROM storage_deletions WHERE file_key LIKE 'audio/late/%'");
});

test("a track sent to another desk while its sender is being erased is a new send: it stays, with its file", async () => {
  const { q } = await import("../src/lib/db");
  const { eraseSender } = await import("../src/lib/privacy");
  const a = await desk("meanwhilea");
  const b = await desk("meanwhileb");
  const e = "meanwhile@erase.io";
  const first = await sentTrack(a, e, "mw-first");
  const there = await stored("audio/mw-second.wav");
  const { tx } = q;
  let sent = false;
  q.tx = ((fn: (db: typeof q) => Promise<unknown>) =>
    tx.call(q, (async (db: typeof q) => {
      const { get } = db;
      db.get = (async (sql: string, ...args: unknown[]) => {
        const row = await get.call(db, sql, ...args);
        if (!sent && sql.includes("FOR NO KEY UPDATE")) {
          sent = true;
          const s = (await get.call(db, "INSERT INTO senders (user_id, email, name, created_at) VALUES (?, ?, 'S', ?) RETURNING id", b, e, t)) as { id: number };
          await db.run(
            "INSERT INTO tracks (user_id, sender_id, title, artist, token, file_key, original_name, mime, size, created_at) VALUES (?,?,'mw-second','A','mw-second','audio/mw-second.wav','t.wav','audio/wav',1,?)",
            b, s.id, t,
          );
        }
        return row;
      }) as never;
      return fn(db);
    }) as never)) as never;
  try {
    assert.equal((await eraseSender(e)).senders, 1);
  } finally {
    q.tx = tx;
  }
  assert.ok(sent);
  assert.equal(first.there(), false);
  assert.equal(there(), true);
  assert.equal(await q.count("SELECT COUNT(*) AS n FROM tracks WHERE token = 'mw-second'"), 1);
});

test("a discarded file is deleted again after its upload link ends, even if the clean-up took it off the list meanwhile", async () => {
  const { q } = await import("../src/lib/db");
  const { storage } = await import("../src/lib/storage");
  const { discardFiles } = await import("../src/lib/deletion");
  await stored("audio/again/a.wav");
  const store = await storage();
  const remove = store.delete;
  store.delete = async (key) => {
    await remove.call(store, key);
    await q.run("DELETE FROM storage_deletions WHERE file_key = ?", key);
  };
  try {
    assert.equal(await discardFiles(["audio/again/a.wav"], "test", { linkLive: true }), true);
  } finally {
    store.delete = remove;
  }
  const row = await q.get<{ not_before: number }>("SELECT not_before FROM storage_deletions WHERE file_key = 'audio/again/a.wav'");
  assert.ok(Number(row?.not_before) > Date.now());
  await q.run("DELETE FROM storage_deletions WHERE file_key = 'audio/again/a.wav'");
});

test("a queued file given a new date while the clean-up deletes it keeps its second delete", async () => {
  const { q } = await import("../src/lib/db");
  const { drainDeletions } = await import("../src/lib/deletion-core");
  const at = Date.now();
  const later = at + 60_000;
  for (const key of ["audio/twice/a.wav", "audio/twice/b.wav"]) await q.run("INSERT INTO storage_deletions (file_key, reason, created_at) VALUES (?, 'test', 1)", key);
  const deleted: string[] = [];
  const store = {
    delete: async (key: string) => {
      deleted.push(key);
      if (deleted.length === 1) await q.run("UPDATE storage_deletions SET not_before = ? WHERE file_key = 'audio/twice/a.wav'", later);
    },
  };
  const left = async () => (await q.all<{ file_key: string }>("SELECT file_key FROM storage_deletions WHERE file_key LIKE 'audio/twice/%'")).map((r) => r.file_key);
  await drainDeletions(q, store, at);
  assert.deepEqual(await left(), ["audio/twice/a.wav"]);
  await drainDeletions(q, store, later);
  assert.deepEqual(deleted.filter((k) => k.startsWith("audio/twice/")), ["audio/twice/a.wav", "audio/twice/b.wav", "audio/twice/a.wav"]);
  assert.deepEqual(await left(), []);
});
