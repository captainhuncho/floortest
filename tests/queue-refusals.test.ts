import { test } from "node:test";
import assert from "node:assert/strict";
import { testDataDir } from "./test-db";
import { form, inRequest, type Jar } from "./request-scope";
import { agreeTerms } from "./agree-terms";

// The Review Queue says what really happened: a change the server refuses answers false, a single track keeps its name
// in the activity log, and search never finds a Projects copy by the name or address behind it. Real actions, real sessions.
process.env.DATA_DIR = testDataDir("ft-queue-refusals-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.RESEND_API_KEY;
delete process.env.S3_BUCKET;
delete process.env.VERCEL_ENV;

const IP = "10.9.0.7";
let n = 0;

async function person(plan = "free") {
  const { q, now } = await import("../src/lib/db");
  n++;
  const id = Number((await q.get<{ id: number }>(
    "INSERT INTO users (email, password_hash, name, handle, plan, kind, tz, created_at, email_verified_at, totp_enabled_at) VALUES (?, 'h', ?, ?, ?, 'dj', 'UTC', ?, ?, ?) RETURNING id",
    `qr${n}@example.test`, `Person ${n}`, `qruser${n}`, plan, now(), now(), now(),
  ))!.id);
  await agreeTerms(id);
  return id;
}

async function senderOf(desk: number, email: string, name = "S") {
  const { q, now } = await import("../src/lib/db");
  return Number((await q.get<{ id: number }>("INSERT INTO senders (user_id, email, name, created_at) VALUES (?, ?, ?, ?) RETURNING id", desk, email, name, now()))!.id);
}

async function track(desk: number, sender: number, title: string) {
  const { q, now } = await import("../src/lib/db");
  n++;
  return Number((await q.get<{ id: number }>(
    "INSERT INTO tracks (user_id, sender_id, title, artist, token, file_key, original_name, mime, size, created_at) VALUES (?, ?, ?, 'Ama', ?, ?, 'u.wav', 'audio/wav', 1, ?) RETURNING id",
    desk, sender, title, `qrtok-${n}`, `audio/qr${n}.wav`, now(),
  ))!.id);
}

async function signIn(userId: number, desk?: number) {
  const { createSession } = await import("../src/lib/auth");
  const jar: Jar = new Map();
  await inRequest(jar, IP, () => createSession(userId));
  if (desk) jar.set("ft_desk", String(desk));
  return jar;
}

const run = async <T,>(jar: Jar, fn: () => Promise<T>) => (await inRequest(jar, IP, fn, { dropAfter: true })).answer as T;
const decisionOf = async (id: number) => {
  const { q } = await import("../src/lib/db");
  return (await q.get<{ decision: string | null }>("SELECT decision FROM tracks WHERE id = ?", id))!.decision;
};
const logOf = async (desk: number, action: string) => {
  const { q } = await import("../src/lib/db");
  return (await q.all<{ detail: string }>("SELECT detail FROM account_log WHERE user_id = ? AND action = ? ORDER BY id", desk, action)).map((r) => r.detail);
};

async function team() {
  const { q, now } = await import("../src/lib/db");
  await q.run("INSERT INTO switches (key, on_, updated_at) VALUES ('teams', 1, ?) ON CONFLICT (key) DO UPDATE SET on_ = 1", now());
  const owner = await person("team");
  const member = await person();
  await q.run("INSERT INTO account_members (account_id, user_id, role, created_at) VALUES (?, ?, 'member', ?)", owner, member, now());
  return { owner, member };
}

test("a Member can't take the owner's decision back, and is told so; their own they can", async () => {
  const { clearDecision, decideTrack } = await import("../src/app/dashboard/actions/review");
  const { owner, member } = await team();
  const id = await track(owner, await senderOf(owner, "one@example.test"), "Night Bus");

  assert.ok(await run(await signIn(owner), () => decideTrack(id, "kept")));
  assert.equal(await run(await signIn(member, owner), () => clearDecision(id)), false, "refused, and the answer says so");
  assert.equal(await decisionOf(id), "kept", "the owner's decision stands");
  assert.deepEqual(await logOf(owner, "decision_cleared"), [], "nothing in the log");

  assert.equal(await run(await signIn(owner), () => clearDecision(id)), true);
  assert.equal(await decisionOf(id), null);

  assert.ok(await run(await signIn(member, owner), () => decideTrack(id, "passed")));
  assert.equal(await run(await signIn(member, owner), () => clearDecision(id)), true, "a Member's own decision clears");
});

test("Undo answers true when it put the decision back, false when someone has answered since, another desk's or gone", async () => {
  const { decideTrack, undoDecision } = await import("../src/app/dashboard/actions/review");
  const { owner, member } = await team();
  const id = await track(owner, await senderOf(owner, "undo@example.test"), "Undo");
  const asOwner = await signIn(owner);
  const asMember = await signIn(member, owner);

  const own = await run(asMember, () => decideTrack(id, "kept"));
  assert.equal(await run(asMember, () => undoDecision(own!)), true);
  assert.equal(await decisionOf(id), null);
  assert.equal((await logOf(owner, "decision_undone")).length, 1);

  const before = await run(asMember, () => decideTrack(id, "kept"));
  assert.ok(await run(asOwner, () => decideTrack(id, "passed")));
  assert.equal(await run(asMember, () => undoDecision(before!)), false, "the owner has answered since");
  assert.equal(await decisionOf(id), "passed", "and their answer stands");
  assert.equal(await run(await signIn(await person()), () => undoDecision(before!)), false, "another desk's");
  assert.equal(await run(asOwner, () => undoDecision({ ...before!, trackId: 999999 })), false, "gone");
  assert.equal((await logOf(owner, "decision_undone")).length, 1, "nothing more in the log");
});

test("a folder's undecided tracks are answered and counted; a second press changes none", async () => {
  const { decideFolder } = await import("../src/app/dashboard/actions/review");
  const { q } = await import("../src/lib/db");
  const desk = await person();
  const sender = await senderOf(desk, "folder@example.test");
  const [a, b] = [await track(desk, sender, "EP 1"), await track(desk, sender, "EP 2")];
  const release = "rel-count".padEnd(20, "x");
  await q.run("INSERT INTO releases (id, user_id, sender_id, title, artist, kind, created_at) VALUES (?, ?, ?, 'EP', 'Artist', 'ep', 0)", release, desk, sender);
  await q.run("UPDATE tracks SET release_id = ? WHERE id IN (?, ?)", release, a, b);
  const jar = await signIn(desk);
  assert.equal(await run(jar, () => decideFolder(release, "kept")), 2);
  assert.equal(await run(jar, () => decideFolder(release, "passed")), 0, "nothing is left undecided");
  assert.equal(await run(await signIn(await person()), () => decideFolder(release, "passed")), 0, "another desk's folder");
  assert.deepEqual([await decisionOf(a), await decisionOf(b)], ["kept", "kept"]);
});

test("another desk's track: clearing and moving answer false and change nothing", async () => {
  const { clearDecision, moveTrack } = await import("../src/app/dashboard/actions/review");
  const { q, now } = await import("../src/lib/db");
  const mine = await person();
  const theirs = await person();
  const id = await track(theirs, await senderOf(theirs, "two@example.test"), "Harbour");
  await q.run("UPDATE tracks SET decision = 'kept', decided_at = ? WHERE id = ?", now(), id);
  const callout = Number((await q.get<{ id: number }>("SELECT id FROM collections WHERE user_id = ? LIMIT 1", mine))?.id ?? 999999);
  const jar = await signIn(mine);
  assert.equal(await run(jar, () => clearDecision(id)), false);
  assert.equal(await run(jar, () => moveTrack(id, form({ collection: String(callout) }))), false);
  assert.equal(await decisionOf(id), "kept");
});

test("moving to a callout that is gone answers false; a real one answers true", async () => {
  const { moveTrack } = await import("../src/app/dashboard/actions/review");
  const { addCollection } = await import("../src/lib/desk");
  const { q } = await import("../src/lib/db");
  const desk = await person("pro");
  const id = await track(desk, await senderOf(desk, "three@example.test"), "Low Orbit");
  await addCollection(desk, "Villagers");
  const to = Number((await q.get<{ id: number }>("SELECT id FROM collections WHERE user_id = ? AND name = 'Villagers'", desk))!.id);
  const jar = await signIn(desk);
  assert.equal(await run(jar, () => moveTrack(id, form({ collection: "999999" }))), false);
  assert.deepEqual(await logOf(desk, "moved"), []);
  assert.equal(await run(jar, () => moveTrack(id, form({ collection: String(to) }))), true);
  assert.deepEqual(await logOf(desk, "moved"), ["Ama – Low Orbit to Villagers"]);
});

test("deleting one track from the menu keeps its name in the activity log; several are counted", async () => {
  const { batchTracks } = await import("../src/app/dashboard/actions/batch");
  const desk = await person();
  const sender = await senderOf(desk, "four@example.test");
  const [a, b, c] = [await track(desk, sender, "Solo"), await track(desk, sender, "Pair 1"), await track(desk, sender, "Pair 2")];
  const jar = await signIn(desk);
  assert.equal((await run(jar, () => batchTracks([a], { type: "delete", confirm: "delete" }))).done, 1);
  assert.equal((await run(jar, () => batchTracks([b, c], { type: "delete", confirm: "delete" }))).done, 2);
  assert.deepEqual(await logOf(desk, "deleted_track"), ["Ama – Solo", "batch · 2 tracks"]);
});

/** A desk with one sent track and one copy from Projects, both behind the same sender. */
async function withCopy(email: string, name: string) {
  const { q, now } = await import("../src/lib/db");
  const desk = await person();
  const sender = await senderOf(desk, email, name);
  const sent = await track(desk, sender, "Sent");
  const copy = await track(desk, sender, "Copy");
  const source = Number((await q.get<{ id: number }>(
    "INSERT INTO library_tracks (user_id, title, artist, file_key, original_name, mime, size, duration, created_at) VALUES (?, 'Copy', 'Ama', ?, 'n.mp3', 'audio/mpeg', 1, 1, ?) RETURNING id",
    desk, `library/qr${copy}.mp3`, now(),
  ))!.id);
  await q.run("UPDATE tracks SET project_track_id = ? WHERE id = ?", source, copy);
  return { desk, sender, sent, copy };
}

test("search finds a sent track by its sender's name or email, never a copy from Projects", async () => {
  const { queueSearch } = await import("../src/app/dashboard/rows");
  const { likeContains, q } = await import("../src/lib/db");
  const { desk, sent, copy } = await withCopy("hidden-address@example.test", "Hidden Name");
  const find = async (text: string) =>
    (await q.all<{ id: number }>(`SELECT t.id FROM tracks t JOIN senders s ON s.id = t.sender_id WHERE t.user_id = ? AND ${queueSearch({ role: "owner" })} ORDER BY t.id`, desk, ...Array(5).fill(likeContains(text)))).map((r) => Number(r.id));
  assert.deepEqual(await find("hidden-address"), [sent]);
  assert.deepEqual(await find("hidden name"), [sent]);
  assert.deepEqual(await find("copy"), [copy], "its title still finds it");
});

test("a Member's search reads the desk's own entry by name only; an A&R / Admin and the owner find it by email", async () => {
  const { queueSearch } = await import("../src/app/dashboard/rows");
  const { likeContains, q } = await import("../src/lib/db");
  const desk = await person();
  const { email } = (await q.get<{ email: string }>("SELECT email FROM users WHERE id = ?", desk))!;
  const own = await track(desk, await senderOf(desk, email, "Desk Holder"), "Added here");
  const sent = await track(desk, await senderOf(desk, "someone-else@example.test", "Kojo"), "Sent in");
  const find = async (role: "owner" | "admin" | "member", text: string) =>
    (await q.all<{ id: number }>(`SELECT t.id FROM tracks t JOIN senders s ON s.id = t.sender_id WHERE t.user_id = ? AND ${queueSearch({ role })} ORDER BY t.id`, desk, ...Array(5).fill(likeContains(text)))).map((r) => Number(r.id));
  for (const role of ["owner", "admin"] as const) assert.deepEqual(await find(role, email), [own], role);
  assert.deepEqual(await find("member", email), [], "the address finds nothing");
  assert.deepEqual(await find("member", email.slice(0, 5)), [], "nor does part of it");
  assert.deepEqual(await find("member", "desk holder"), [own], "the name still does");
  assert.deepEqual(await find("member", "someone-else"), [sent], "and so does another sender's address");
});

test("the Sender filter never names or finds a copy from Projects", async () => {
  const { QUEUE_SENDER, QUEUE_SENDERS } = await import("../src/app/dashboard/rows");
  const { q, now } = await import("../src/lib/db");
  const { desk, sender, sent } = await withCopy("filter@example.test", "Filter Name");
  const names = async () => (await q.all<{ name: string }>(QUEUE_SENDERS, desk)).map((r) => r.name);
  const found = await q.all<{ id: number }>(`SELECT t.id FROM tracks t WHERE t.user_id = ? AND ${QUEUE_SENDER}`, desk, sender);
  assert.deepEqual(found.map((r) => Number(r.id)), [sent]);
  assert.deepEqual(await names(), ["Filter Name"]);
  await q.run("UPDATE tracks SET deleted_at = ? WHERE id = ?", now(), sent);
  assert.deepEqual(await names(), [], "only the copy is left, so the name goes");
});

test("Verified only leaves a copy from Projects out, and a list row says nothing about who is behind one", async () => {
  const { QUEUE_VERIFIED, senderLinksShown, senderShown } = await import("../src/app/dashboard/rows");
  const { q, now } = await import("../src/lib/db");
  const { desk, sender, sent } = await withCopy("verified@example.test", "Verified Name");
  await q.run("UPDATE senders SET verified_at = ? WHERE id = ?", now(), sender);
  const found = await q.all<{ id: number }>(`SELECT t.id FROM tracks t JOIN senders s ON s.id = t.sender_id WHERE t.user_id = ? AND ${QUEUE_VERIFIED}`, desk);
  assert.deepEqual(found.map((r) => Number(r.id)), [sent]);
  const row = { sender_id: 9, sender_name: "Verified Name", sender_email: "verified@example.test", sender_verified: 1, sender_links: JSON.stringify([{ kind: "website", url: "https://example.test/" }]) };
  assert.deepEqual(senderShown({ ...row, project_track_id: 7 }), { senderId: 0, sender: "From your projects", senderEmail: "", senderVerified: false, canReply: false });
  assert.deepEqual(senderLinksShown({ ...row, project_track_id: 7 }), []);
  assert.deepEqual(senderShown({ ...row, project_track_id: null }), { senderId: 9, sender: "Verified Name", senderEmail: "verified@example.test", senderVerified: true, canReply: true });
});

test("a note answers true once saved, and false when nothing was: empty, another desk's, gone, or a copy", async () => {
  const { addNote } = await import("../src/app/dashboard/actions/review");
  const { q } = await import("../src/lib/db");
  const { desk, sender, sent, copy } = await withCopy("note@example.test", "Note Name");
  const other = await withCopy("note2@example.test", "Other Name");
  const jar = await signIn(desk);
  const note = (s: number, t: number, body: string) => run(jar, () => addNote(s, t, form({ body })));
  assert.equal(await note(sender, sent, "   "), false);
  assert.equal(await note(sender, copy, "On a copy"), false);
  assert.equal(await note(other.sender, other.sent, "Not mine"), false);
  assert.equal(await note(sender, 999999, "Gone"), false);
  assert.equal(await note(sender, sent, "Play this late"), true);
  const saved = await q.all<{ detail: string }>("SELECT detail FROM events WHERE type = 'note' AND user_id IN (?, ?)", desk, other.desk);
  assert.deepEqual(saved.map((r) => r.detail), ["Play this late"]);
});

test("shortlisting answers true when it changed, false for a track that isn't on this desk", async () => {
  const { shortlistTrack } = await import("../src/app/dashboard/actions/team");
  const { q } = await import("../src/lib/db");
  const { owner, member } = await team();
  const id = await track(owner, await senderOf(owner, "five@example.test"), "Short");
  const elsewhere = await person();
  const theirs = await track(elsewhere, await senderOf(elsewhere, "six@example.test"), "Theirs");
  const jar = await signIn(member, owner);
  assert.equal(await run(jar, () => shortlistTrack(id)), true);
  assert.equal(await run(jar, () => shortlistTrack(theirs)), false);
  const marked = await q.all<{ track_id: number }>("SELECT track_id FROM track_shortlist WHERE track_id IN (?, ?)", id, theirs);
  assert.deepEqual(marked.map((r) => Number(r.track_id)), [id]);
});

test("energy and cues save on this desk's track and answer false for another desk's", async () => {
  const { savePrep } = await import("../src/app/dashboard/actions/review");
  const { q } = await import("../src/lib/db");
  const mine = await person();
  const theirs = await person();
  const [own, other] = [await track(mine, await senderOf(mine, "seven@example.test"), "Own"), await track(theirs, await senderOf(theirs, "eight@example.test"), "Other")];
  const jar = await signIn(mine);
  assert.equal(await run(jar, () => savePrep(own, 4, [{ at: 1, label: "drop" }])), true);
  assert.equal(await run(jar, () => savePrep(other, 4, [])), false);
  const energy = await q.all<{ energy: number | null }>("SELECT energy FROM tracks WHERE id IN (?, ?) ORDER BY id", own, other);
  assert.deepEqual(energy.map((r) => r.energy), [4, null]);
});
