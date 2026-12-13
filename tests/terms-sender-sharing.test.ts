import { test } from "node:test";
import assert from "node:assert/strict";
import { testDataDir } from "./test-db";
import { inRequest } from "./request-scope";

// A sender's track is stored shareable only if the Terms carry the sharing wording and they accepted that exact text
// (owner, 12 Dec: someone who accepted earlier Terms isn't asked again, so hasn't agreed to wording added since).
// While the Terms are held on the earlier wording, no sender's track is shareable, whoever they are.
process.env.DATA_DIR = testDataDir("ft-terms-sender-sharing-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.S3_BUCKET;
delete process.env.SCAN_URL;
delete process.env.RESEND_API_KEY;
delete process.env.VERCEL_ENV;
delete process.env.ADMIN_EMAILS;

function wav() {
  const n = 8000;
  const b = Buffer.alloc(44 + n * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + n * 2, 4); b.write("WAVE", 8); b.write("fmt ", 12);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(8000, 24);
  b.writeUInt32LE(16000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin(i / 10) * 3000), 44 + i * 2);
  return new Uint8Array(b);
}

let n = 0;

async function setup() {
  const { q, now, USER_COLUMNS } = await import("../src/lib/db");
  const { setSwitch } = await import("../src/lib/switches");
  const { forgetTerms } = await import("../src/lib/terms-record");
  const t = now();
  const uid = (await q.get<{ id: number }>(
    "INSERT INTO users (email, password_hash, name, handle, plan, kind, tz, created_at, email_verified_at) VALUES ('desk@x.io', 'h', 'Desk', 'sharedesk', 'pro', 'dj', 'UTC', ?, ?) RETURNING id",
    t, t,
  ))!.id;
  const col = (await q.get<{ id: number }>("INSERT INTO collections (user_id, name, created_at, allow_sharing) VALUES (?, 'Open', ?, 1) RETURNING id", uid, t))!.id;
  await q.run("UPDATE users SET active_collection_id = ? WHERE id = ?", col, uid);
  await setSwitch("sharing", true, uid);
  forgetTerms();
  return (await q.get(`SELECT ${USER_COLUMNS} FROM users WHERE id = ?`, uid))! as never;
}

async function send(receiver: { id: number }, email: string) {
  const { q, now } = await import("../src/lib/db");
  const { storage } = await import("../src/lib/storage");
  const { completeUpload } = await import("../src/lib/intake");
  const file = wav();
  const id = `up-share-${++n}`;
  const key = `audio/${receiver.id}/${id}.wav`;
  await (await storage()).put(key, file, "audio/wav");
  const meta = { name: "S", email, emailConfirmed: true, title: `T${n}`, artist: "A", message: "", releaseStatus: "unsigned", aiUse: "none", mixStatus: "mastered", genre: "House", originalName: "t.wav" };
  await q.run("INSERT INTO uploads (id, receiver_id, file_key, ext, size, meta, ip, created_at) VALUES (?, ?, ?, '.wav', ?, ?, '5.5.5.5', ?)", id, receiver.id, key, file.length, JSON.stringify(meta), now());
  const track = (await inRequest(new Map(), "203.0.113.70", () => completeUpload(receiver as never, id, { duration: 1, bpm: null, peaks: null }), { dropAfter: true })).answer as { id: number };
  return (await q.get<{ share_ok: number; share_terms: string | null }>("SELECT share_ok, share_terms FROM tracks WHERE id = ?", track.id))!;
}

test("sharing on: agreement is to the exact current text; while the Terms hold the earlier wording, no sender's track is shareable", async () => {
  const { q, now } = await import("../src/lib/db");
  const { currentTerms, recordAcceptance, termsHash, senderTermsState } = await import("../src/lib/terms-record");
  const { agreesToCurrentTerms } = await import("../src/lib/terms-record");
  const receiver = await setup();
  const current = await currentTerms();
  assert.doesNotMatch(current.body, /Private sharing\. If the receiver's collection allows private sharing/, "the Terms are held on the earlier wording");

  const body = `Terms of Use\nLast updated 1 January 2026\n\nOld\nEarlier wording.`;
  const old = { version: "1 January 2026", hash: termsHash(body), body };
  await q.run("INSERT INTO terms_versions (hash, version, body, created_at) VALUES (?,?,?,?)", old.hash, old.version, old.body, now());
  await recordAcceptance({ email: "old@send.io" }, "Old", old);
  await recordAcceptance({ email: "new@send.io" }, "New", current);

  const oldState = await senderTermsState("old@send.io");
  assert.equal(oldState.termsNeeded, false, "not asked again");
  assert.equal(oldState.sharingAgreed, false, "so the form doesn't say the track can be shared");
  assert.equal((await senderTermsState("new@send.io")).sharingAgreed, true);
  assert.equal((await senderTermsState("first@send.io")).sharingAgreed, true, "someone ticking now accepts the current text");
  assert.equal(await agreesToCurrentTerms({ email: "old@send.io" }), false);
  assert.equal(await agreesToCurrentTerms({ email: "new@send.io" }), true);

  const fromOld = await send(receiver, "old@send.io");
  assert.equal(fromOld.share_ok, 0, "earlier acceptor: not shareable");
  assert.equal(fromOld.share_terms, null, "and no sharing agreement is recorded");
  const fromNew = await send(receiver, "new@send.io");
  assert.equal(fromNew.share_ok, 0, "current acceptor too: the Terms don't carry the sharing wording yet");
  assert.equal(fromNew.share_terms, null);
});
