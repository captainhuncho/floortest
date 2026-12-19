import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { testDataDir } from "./test-db";

// A throwaway local database and file storage for this test only, set before the app's modules load.
process.env.DATA_DIR = testDataDir("ft-track-art-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.S3_BUCKET;
delete process.env.STORAGE_DRIVER;

/** Only the PNG signature and a few bytes: right magic, but not an image anything can decode. */
const FAKE_PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0, 0, 0, 0, 1, 2, 3, 4]);
/** A real 64x64 PNG. */
const realPng = async () => {
  const sharp = (await import("sharp")).default;
  return new Uint8Array(await sharp({ create: { width: 64, height: 64, channels: 3, background: { r: 200, g: 40, b: 90 } } }).png().toBuffer());
};
const isWebp = (b: Uint8Array) => String.fromCharCode(...b.slice(0, 4)) === "RIFF" && String.fromCharCode(...b.slice(8, 12)) === "WEBP";

async function track(token: string) {
  const { q } = await import("../src/lib/db");
  const t = Date.now();
  await q.run("UPDATE plans SET track_art = 1 WHERE id = 'team'");
  const owner =
    (await q.get<{ id: number }>("SELECT id FROM users WHERE handle = 'art'"))?.id ??
    (await q.get<{ id: number }>(
      "INSERT INTO users (email, password_hash, name, handle, plan, tz, created_at, email_verified_at) VALUES ('art@x.io', 'h', 'Art', 'art', 'team', 'UTC', ?, ?) RETURNING id",
      t, t,
    ))!.id;
  const sender = (await q.get<{ id: number }>("INSERT INTO senders (user_id, email, name, created_at) VALUES (?, ?, 'S', ?) RETURNING id", owner, `${token}@x.io`, t))!.id;
  const id = (await q.get<{ id: number }>(
    "INSERT INTO tracks (user_id, sender_id, title, artist, token, file_key, original_name, mime, size, created_at) VALUES (?,?,'T','A',?,'audio/a.wav','a.wav','audio/wav',1,?) RETURNING id",
    owner, sender, token, t,
  ))!.id;
  // Since migration 0126 every track has its hash: rows made here get it as the migration gave old ones.
  await q.run("UPDATE tracks SET token_hash = encode(sha256(convert_to(token, 'UTF8')), 'hex') WHERE token_hash IS NULL AND token IS NOT NULL");
  const { attachTrackArt } = await import("../src/lib/track-art");
  const call = (body: object) => attachTrackArt(token, body);
  const artKey = async () => (await q.get<{ art_key: string | null }>("SELECT art_key FROM tracks WHERE id = ?", id))!.art_key;
  const pending = async () => (await q.get<{ file_key: string }>("SELECT file_key FROM uploads WHERE meta::jsonb->>'kind' = 'track_art' AND (meta::jsonb->>'trackId')::bigint = ?", id))?.file_key;
  return { call, artKey, pending };
}

test("artwork is checked on a sealed copy: writing to the upload link afterwards changes nothing", async () => {
  const { storage } = await import("../src/lib/storage");
  const store = await storage();
  const { call, artKey, pending } = await track("tok-art");
  const PNG = await realPng();

  assert.equal((await call({ type: "image/png", size: PNG.length })).status, 200);
  const staging = (await pending())!;
  assert.ok(staging, "the upload is recorded, so an abandoned one is cleaned up with the others");
  assert.equal(await artKey(), null, "nothing is the artwork until it's checked");

  await store.put(staging, PNG, "image/png");
  assert.equal((await call({ done: true })).status, 200);
  const art = (await artKey())!;
  assert.ok(art && art !== staging, "the artwork is a sealed copy, not the file the upload link points at");
  assert.equal(await pending(), undefined, "the upload record is gone");

  // The sender's upload link may still be valid: writing to it again can't touch the sealed artwork.
  await store.put(staging, new Uint8Array([1, 2, 3]), "image/png");
  assert.ok(isWebp(await store.read(art, 0, 11)), "still the checked (re-encoded) image");
  assert.equal((await call({ type: "image/png", size: PNG.length })).status, 409, "only the first artwork sticks");
});

test("a file that isn't the declared image is refused and leaves nothing behind", async () => {
  const { storage } = await import("../src/lib/storage");
  const { call, artKey, pending } = await track("tok-art2");
  await call({ type: "image/png", size: 20 });
  await (await storage()).put((await pending())!, new Uint8Array(20).fill(7), "image/png");
  assert.equal((await call({ done: true })).status, 415);
  assert.equal(await artKey(), null);
  assert.equal(await pending(), undefined);
});

test("artwork is decoded and re-encoded, so nothing rides along behind a valid image header", async () => {
  const { storage } = await import("../src/lib/storage");
  const store = await storage();

  // Right magic bytes, but not an image: refused, nothing kept.
  const fake = await track("tok-art3");
  await fake.call({ type: "image/png", size: FAKE_PNG.length });
  await store.put((await fake.pending())!, FAKE_PNG, "image/png");
  assert.equal((await fake.call({ done: true })).status, 415);
  assert.equal(await fake.artKey(), null);
  assert.equal(await fake.pending(), undefined);

  // A real image with a payload after it: what is kept is a fresh WebP, not the bytes sent.
  const payload = new Uint8Array(200 * 1024).fill(0x4d);
  const sent = new Uint8Array([...(await realPng()), ...payload]);
  const real = await track("tok-art4");
  await real.call({ type: "image/png", size: sent.length });
  const staging = (await real.pending())!;
  await store.put(staging, sent, "image/png");
  assert.equal((await real.call({ done: true })).status, 200);
  const art = (await real.artKey())!;
  assert.match(art, /\.webp$/);
  const head = (await store.head(art))!;
  assert.ok(head.size < 10 * 1024, "the appended payload is gone");
  assert.ok(isWebp(await store.read(art, 0, 11)));
});

test("a type or size that isn't a real one is refused like a wrong one", async () => {
  const { q } = await import("../src/lib/db");
  const { call, pending } = await track("tok-art-odd");
  const ask = async (body: object) => {
    await q.run("DELETE FROM rate_events");
    return call(body);
  };
  const odd = [{ toString: 1, valueOf: 1 }, [[{ toString: 1 }]], "a\u0000b"];
  for (const type of [...odd, "constructor", "toString"]) assert.deepEqual(await ask({ type, size: 10 }), await ask({ type: "nope", size: 10 }), JSON.stringify(type));
  for (const size of odd) assert.deepEqual(await ask({ type: "image/png", size }), await ask({ type: "image/png", size: "nope" }), JSON.stringify(size));
  assert.equal(await pending(), undefined, "no upload was started");
});

test("refused artwork that can't be cleaned up yet keeps its record for the sweep, and can't be finished again", async () => {
  const { storage } = await import("../src/lib/storage");
  const { whileInUseCheckFails } = await import("./fail-in-use");
  const store = await storage();
  const { q } = await import("../src/lib/db");
  const { call, artKey, pending } = await track("tok-art-keep");
  await call({ type: "image/png", size: 20 });
  const id = (await q.get<{ id: string }>("SELECT id FROM uploads WHERE file_key = ?", await pending()))!.id;
  await store.put((await pending())!, new Uint8Array(20).fill(7), "image/png");
  assert.equal((await whileInUseCheckFails(() => call({ done: true }))).status, 415);
  assert.equal(await artKey(), null);
  const kept = await q.get<{ file_key: string; meta: string; created_at: number }>("SELECT file_key, meta, created_at FROM uploads WHERE id = ?", id);
  assert.ok(kept, "the record stays");
  assert.ok(await store.head(kept.file_key), "and points at the file that's still there");
  assert.deepEqual([kept.meta, Number(kept.created_at)], ['{"kind":"refused"}', 0], "marked, with nothing about the send left in it");
  assert.equal((await call({ done: true })).status, 404, "there is nothing to finish any more");
});

test("a re-encoded copy that couldn't be recorded is named in an incident, and the checked copy stays", async () => {
  const { storage } = await import("../src/lib/storage");
  const { q } = await import("../src/lib/db");
  const store = await storage();
  const { call, artKey, pending } = await track("tok-art-named");
  const PNG = await realPng();
  await call({ type: "image/png", size: PNG.length });
  await store.put((await pending())!, PNG, "image/png");
  const { tx } = q;
  let steps = 0;
  q.tx = (async (...args: unknown[]) => {
    if (++steps === 2) throw new Error("Connection terminated unexpectedly");
    return (tx as (...a: unknown[]) => unknown).apply(q, args);
  }) as never;
  try {
    await assert.rejects(call({ done: true }), /Connection terminated/);
  } finally {
    q.tx = tx;
  }
  assert.ok(await store.head((await pending())!), "the upload still points at a file that's there");
  assert.ok(await q.get("SELECT 1 FROM incidents WHERE message = 'A sealed upload may have no record' AND detail LIKE 'track-art/%.webp%'"));
  assert.equal((await call({ done: true })).status, 200, "a retry finishes it");
  assert.ok(isWebp(await store.read((await artKey())!, 0, 11)));
});

test("a sender erased while their artwork is checked: the answer is Not found and no picture is kept", async () => {
  const { q } = await import("../src/lib/db");
  const { storage, localStoragePath } = await import("../src/lib/storage");
  const { eraseSender } = await import("../src/lib/privacy");
  const store = await storage();
  const { call, pending } = await track("tok-erased");
  const PNG = await realPng();
  await call({ type: "image/png", size: PNG.length });
  const staging = (await pending())!;
  await store.put(staging, PNG, "image/png");
  const dir = path.dirname(localStoragePath(staging));
  const before = fs.readdirSync(dir).filter((f) => localStoragePath(staging) !== path.join(dir, f));
  // Erased after the first check copy is recorded, before the picture itself is written.
  const { stream } = store;
  let erased = false;
  store.stream = (async (...args: Parameters<typeof stream>) => {
    const answer = await stream.apply(store, args);
    if (!erased && args[1] === undefined) {
      const bytes = new Uint8Array(await new Response(answer.body).arrayBuffer());
      erased = true;
      await eraseSender("tok-erased@x.io");
      return { ...answer, body: new Response(bytes).body! };
    }
    return answer;
  }) as typeof stream;
  try {
    assert.deepEqual(await call({ done: true }), { status: 404, body: { error: "Not found" } });
  } finally {
    store.stream = stream;
  }
  assert.ok(erased);
  assert.deepEqual(fs.readdirSync(dir).filter((f) => !before.includes(f)), [], "nothing new is left in storage");
  assert.equal(await q.count("SELECT COUNT(*) AS n FROM senders WHERE email = 'tok-erased@x.io'"), 0);
});
