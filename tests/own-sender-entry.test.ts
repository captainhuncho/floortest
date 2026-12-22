import { test } from "node:test";
import assert from "node:assert/strict";
import { testDataDir } from "./test-db";

// A desk that adds a track to its own collection is filed under a sender entry of its own. The entry is linked to the
// account and marked verified once the owner's email is confirmed, and stays the desk's own when that email changes.
process.env.DATA_DIR = testDataDir("ft-own-entry-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.S3_BUCKET;
delete process.env.SCAN_URL;
delete process.env.RESEND_API_KEY;
delete process.env.VERCEL_ENV;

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

async function desk(name: string, confirmed: boolean) {
  const { q } = await import("../src/lib/db");
  const t = Date.now();
  const email = `${name}@example.test`;
  const id = Number((await q.get<{ id: number }>(
    "INSERT INTO users (email, password_hash, name, handle, plan, kind, tz, created_at, email_verified_at) VALUES (?, 'h', ?, ?, 'team', 'dj', 'UTC', ?, ?) RETURNING id",
    email, name, `ownentry${name}`, t, confirmed ? t : null,
  ))!.id);
  const collection = Number((await q.get<{ id: number }>("INSERT INTO collections (user_id, name, created_at) VALUES (?, 'Mine', ?) RETURNING id", id, t))!.id);
  return { id, email, collection };
}
type Desk = Awaited<ReturnType<typeof desk>>;

/** The owner adds a track to their collection: started, uploaded and finished as the website does it. */
async function add(d: Desk, title: string) {
  const { q, USER_COLUMNS } = await import("../src/lib/db");
  const { startOwnerUpload, completeUpload } = await import("../src/lib/intake");
  const { storage } = await import("../src/lib/storage");
  const owner = (await q.get(`SELECT ${USER_COLUMNS} FROM users WHERE id = ?`, d.id))! as never;
  const file = wav();
  const { uploadId } = await startOwnerUpload(owner, d.collection, { fileName: "own.wav", size: file.length, title, artist: "A", genre: "House", rights: true });
  const { file_key } = (await q.get<{ file_key: string }>("SELECT file_key FROM uploads WHERE id = ?", uploadId))!;
  await (await storage()).put(file_key, file, "audio/wav");
  await completeUpload(owner, uploadId, { duration: 1, bpm: null, peaks: null });
}
const entry = async (deskId: number, email: string) => {
  const { q } = await import("../src/lib/db");
  return (await q.get<{ id: number; account_id: number | null; verified_at: number | null }>("SELECT id, account_id, verified_at FROM senders WHERE user_id = ? AND email = ?", deskId, email))!;
};
const plainEntry = async (deskId: number, email: string) => {
  const { q } = await import("../src/lib/db");
  await q.run("INSERT INTO senders (user_id, email, name, created_at) VALUES (?, ?, 'Someone', ?)", deskId, email, Date.now());
};
/** What a Member of the desk reads as this entry's email. */
const memberReads = async (d: Desk, senderId: number) => {
  const { q } = await import("../src/lib/db");
  const { senderEmailFor } = await import("../src/lib/sender-email");
  const member = await desk(`m${d.id}s${senderId}t${Math.random().toString(36).slice(2, 7)}`, true);
  await q.run("INSERT INTO account_members (account_id, user_id, role, created_at) VALUES (?, ?, 'member', ?)", d.id, member.id, Date.now());
  return senderEmailFor({ id: d.id, actor_id: member.id, role: "member" }, senderId);
};
/** The email change: asked for by the person or by staff, then confirmed from the new address. */
async function change(d: Desk, to: string, by: "user" | "admin") {
  const { q } = await import("../src/lib/db");
  const { requestEmailChange, confirmEmailChange } = await import("../src/lib/accounts");
  const { hashToken } = await import("../src/lib/token-hash");
  assert.equal(await requestEmailChange(d.id, to, by), null);
  const token = `own-entry-${d.id}-${to}`;
  await q.run("UPDATE users SET pending_email_token = ? WHERE id = ?", hashToken(token), d.id);
  assert.equal((await confirmEmailChange(token, d.id))?.to, to);
}

test("a confirmed owner's own entry is linked and verified; an unconfirmed owner's is neither, until they confirm and add again", async () => {
  const { q } = await import("../src/lib/db");
  const sure = await desk("sure", true);
  await add(sure, "One");
  const linked = await entry(sure.id, sure.email);
  assert.equal(linked.account_id, sure.id);
  assert.ok(linked.verified_at);

  const not = await desk("notyet", false);
  await add(not, "One");
  const plain = await entry(not.id, not.email);
  assert.deepEqual([plain.account_id, plain.verified_at], [null, null]);
  assert.equal(await memberReads(not, plain.id), "", "a Member reads it by name only");

  await q.run("UPDATE users SET email_verified_at = ? WHERE id = ?", Date.now(), not.id);
  await add(not, "Two");
  const now = await entry(not.id, not.email);
  assert.equal(now.id, plain.id, "the same entry");
  assert.equal(now.account_id, not.id);
  assert.ok(now.verified_at);
});

test("the desk's own entry stays its own when the owner's confirmed email changes; other entries are left alone", async () => {
  const { q } = await import("../src/lib/db");
  const d = await desk("mover", false);
  const other = await desk("neighbour", true);
  await add(d, "One");
  await plainEntry(other.id, d.email);
  await plainEntry(d.id, "sender@example.test");
  await q.run("UPDATE users SET email_verified_at = ? WHERE id = ?", Date.now(), d.id);

  await change(d, "moved@example.test", "user");
  const own = await entry(d.id, d.email);
  assert.equal(own.account_id, d.id);
  assert.equal(await memberReads(d, own.id), "");
  assert.equal((await entry(other.id, d.email)).account_id, null, "another desk's entry for the same address");
  const sender = await entry(d.id, "sender@example.test");
  assert.equal(sender.account_id, null, "a sender's entry on the same desk");
  assert.equal(await memberReads(d, sender.id), "sender@example.test");
});

test("an entry for an address that was never confirmed isn't linked when staff change it", async () => {
  const d = await desk("typo", false);
  await add(d, "One");
  await change(d, "right@example.test", "admin");
  assert.equal((await entry(d.id, d.email)).account_id, null);
});

test("an entry that already belongs to an account keeps it", async () => {
  const { q } = await import("../src/lib/db");
  const d = await desk("kept", true);
  const other = await desk("holder", true);
  await plainEntry(d.id, d.email);
  await q.run("UPDATE senders SET account_id = ? WHERE user_id = ?", other.id, d.id);
  await change(d, "kept-new@example.test", "user");
  assert.equal((await entry(d.id, d.email)).account_id, other.id);
});
