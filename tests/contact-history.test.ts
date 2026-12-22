import { test } from "node:test";
import assert from "node:assert/strict";
import { testDataDir } from "./test-db";

// A throwaway local database for this test only, set before the app's modules load.
process.env.DATA_DIR = testDataDir("ft-contact-history-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;

// 1 Nov: one contact's page loaded every track (whole rows) and every reply and note they ever had. The counts still
// cover everything; the track list and the conversation are the latest ones only.
test("a contact's page counts every track but lists the latest 50 tracks and 200 messages", async () => {
  const { q } = await import("../src/lib/db");
  const { contactHistory, tracksShown, MAX_MESSAGES, TRACK_PAGE } = await import("../src/lib/contact");
  const t0 = 1_700_000_000_000;
  const desk = (await q.get<{ id: number }>("INSERT INTO users (email, password_hash, name, handle, plan, tz, created_at) VALUES ('ch@desk.io', 'h', 'C', 'chdesk', 'pro', 'UTC', ?) RETURNING id", t0))!.id;
  const sender = async (email: string) => (await q.get<{ id: number }>("INSERT INTO senders (user_id, email, name, created_at) VALUES (?, ?, 'S', ?) RETURNING id", desk, email, t0))!.id;
  const sam = await sender("sam@ch.io");
  const other = await sender("other@ch.io");
  for (let i = 0; i < 60; i++)
    await q.run(
      `INSERT INTO tracks (user_id, sender_id, title, artist, token, file_key, original_name, mime, size, created_at, message, decision, downloaded_at)
       VALUES (?,?,?,'A',?,'audio/x.wav','x.wav','audio/wav',1,?,?,?,?)`,
      desk, sam, `T${i}`, `tok-ch-${i}`, t0 + i * 1000, i % 2 ? "" : `m${i}`, i < 7 ? "kept" : null, i < 3 ? t0 : null,
    );
  await q.run("INSERT INTO tracks (user_id, sender_id, title, artist, token, file_key, original_name, mime, size, created_at, message) VALUES (?,?,'Theirs','A','tok-ch-o','audio/o.wav','o.wav','audio/wav',1,?,'not sam')", desk, other, t0);
  // 30 track messages plus 180 notes: 210 in all, more than the conversation shows.
  for (let i = 0; i < 180; i++)
    await q.run("INSERT INTO events (user_id, sender_id, track_id, type, detail, created_at) VALUES (?,?,NULL,'note',?,?)", desk, sam, `n${i}`, t0 + 100_000 + i);

  const h = await contactHistory(desk, desk, sam, tracksShown(undefined));
  assert.deepEqual([h.sent, h.kept, h.downloaded], [60, 7, 3], "counts cover every track");
  assert.equal(h.firstSent, t0);
  assert.equal(h.lastSent, t0 + 59_000);
  assert.equal(h.tracks.length, TRACK_PAGE);
  assert.equal(h.tracks[0].title, "T59", "newest first");
  assert.ok(!("token" in h.tracks[0]) && !("file_key" in h.tracks[0]), "only the columns the page shows");
  assert.equal((await contactHistory(desk, desk, sam, tracksShown("51"))).tracks.length, 60, "Show more rounds up to the next page");

  assert.equal(h.thread.length, MAX_MESSAGES);
  assert.equal(h.olderMessages, true);
  assert.equal(h.thread.at(-1)!.text, "n179", "the newest is last");
  assert.ok(h.thread.every((m, i) => i === 0 || m.at >= h.thread[i - 1].at), "oldest first");
  assert.ok(!h.thread.some((m) => m.text === "not sam"), "another sender's messages stay out");

  const oldest = (await q.get<{ id: number }>("SELECT id FROM tracks WHERE sender_id = ? AND title = 'T0'", sam))!;
  const before = await contactHistory(desk, desk, sam, TRACK_PAGE, oldest.id);
  assert.deepEqual(before.thread.map((line) => line.text), ["m0"]);
  for (const kind of ["note", "reply"]) {
    await q.run("INSERT INTO events (user_id, sender_id, track_id, type, detail, created_at) VALUES (?,?,?,?,?,?)",
      desk, sam, oldest.id, kind, kind === "note" ? "private" : "feedback", t0 + 5);
  }
  const wrong = await contactHistory(desk, desk, other, TRACK_PAGE, oldest.id);
  assert.deepEqual(wrong.tracks, []);
  assert.deepEqual(wrong.thread, []);
  const conversation = await contactHistory(desk, desk, sam, TRACK_PAGE, oldest.id);
  assert.deepEqual(conversation.tracks.map((t) => t.id), [oldest.id], "the track is outside the first page");
  assert.deepEqual(conversation.thread.map((line) => line.text), ["m0", "feedback"], "exclude notes and apply the submission filter before the contact history limit");

  await q.run("INSERT INTO events (user_id, sender_id, track_id, type, detail, created_at) SELECT ?, ?, ?, 'reply', 'answer', cast(? as bigint) + i FROM generate_series(1, 200) AS i", desk, sam, oldest.id, t0 + 500);
  const earlier = await contactHistory(desk, desk, sam, TRACK_PAGE, oldest.id, 1);
  assert.deepEqual(earlier.thread.map((m) => m.text), ["m0", "feedback"]);
  assert.equal(earlier.olderMessages, false);
  const newest = await contactHistory(desk, desk, sam, TRACK_PAGE, oldest.id);
  for (const page of [-1, 0.5, NaN, Infinity]) assert.deepEqual((await contactHistory(desk, desk, sam, TRACK_PAGE, oldest.id, page)).thread, newest.thread, `page ${page} is the first`);

  // Messages from the same moment keep the order they were written in, past ten as well.
  const same = await contactHistory(desk, desk, other, TRACK_PAGE);
  await q.run("INSERT INTO events (user_id, sender_id, type, detail, created_at) SELECT ?, ?, 'note', 'n' || i, ? FROM generate_series(1, 120) AS i ORDER BY i", desk, other, t0 + 9000);
  assert.deepEqual((await contactHistory(desk, desk, other, TRACK_PAGE)).thread.map((m) => m.text), [...same.thread.map((m) => m.text), ...Array.from({ length: 120 }, (_, i) => `n${i + 1}`)]);
  await q.run("DELETE FROM events WHERE sender_id = ? AND type = 'note'", other);

  assert.equal(tracksShown("-5"), TRACK_PAGE);
  assert.equal(tracksShown("999999"), 1000);
  const quiet = await contactHistory(desk, desk, other, TRACK_PAGE);
  assert.deepEqual([quiet.sent, quiet.thread.length, quiet.olderMessages], [1, 1, false]);

  // Per-person rules (B8): read as someone who doesn't work this desk, the same sender shows nothing at all, even if
  // their id got past the page's own check. A teammate of the desk sees it as the owner does.
  const stranger = (await q.get<{ id: number }>("INSERT INTO users (email, password_hash, name, handle, plan, tz, created_at) VALUES ('x@ch.io', 'h', 'X', 'chstranger', 'pro', 'UTC', ?) RETURNING id", t0))!.id;
  const forged = await contactHistory(stranger, stranger, sam, TRACK_PAGE);
  assert.deepEqual([forged.sent, forged.kept, forged.tracks.length, forged.thread.length, forged.firstSent], [0, 0, 0, 0, undefined], "nothing from another desk");
  const mate = (await q.get<{ id: number }>("INSERT INTO users (email, password_hash, name, handle, plan, tz, created_at) VALUES ('m@ch.io', 'h', 'M', 'chmate', 'pro', 'UTC', ?) RETURNING id", t0))!.id;
  await q.run("INSERT INTO account_members (account_id, user_id, role, created_at) VALUES (?, ?, 'member', ?)", desk, mate, t0);
  assert.equal((await contactHistory(mate, desk, sam, TRACK_PAGE)).sent, 60, "a teammate reads the team desk's contact");
});

test("the contacts pages read through the person scope", async () => {
  const fs = await import("node:fs");
  const read = (p: string) => fs.readFileSync(new URL(`../src/app/dashboard/${p}`, import.meta.url), "utf8");
  const list = read("contacts/page.tsx");
  // The list reads live in src/lib/contacts-list.ts (shared with the app's routes, board #560).
  assert.doesNotMatch(list, /\bq\.(all|get|count|run)/, "the page runs no query itself");
  const shared = fs.readFileSync(new URL("../src/lib/contacts-list.ts", import.meta.url), "utf8");
  assert.equal((shared.match(/asPerson\(user\.actor_id, /g) ?? []).length, 3, "the three list reads, each as the person");
  assert.equal((shared.match(/\bq\.(all|get|count|run)\b/g) ?? []).length, 3, "no query outside the person scope");
  assert.match(read("contacts/[id]/page.tsx"), /contactHistory\(user\.actor_id, /);
});

test("People keeps newest tracks first across search and pages, then undated contacts", async () => {
  const { q } = await import("../src/lib/db");
  const { contactRows } = await import("../src/lib/contacts-list");
  const { id } = (await q.get<{ id: number }>("INSERT INTO users (email, password_hash, name, handle, plan, tz, created_at) VALUES ('order@desk.io', 'h', 'D', 'orderdesk', 'pro', 'UTC', 1000) RETURNING id"))!;
  for (const [i, name] of ["Alex", "Alex", "Zara", "Ana"].entries()) {
    const sender = await q.get<{ id: number }>("INSERT INTO senders (user_id, email, name, created_at) VALUES (?, ?, ?, 1000) RETURNING id", id, "p" + i + "@desk.io", name);
    if (i < 3) await q.run("INSERT INTO tracks (user_id, sender_id, title, artist, token, file_key, original_name, mime, size, created_at) VALUES (?,?,'Mix','A',?,'audio/x.wav','x.wav','audio/wav',1,?)", id, sender!.id, "tok-order-" + i, 1000 + i);
  }
  const emails = async (offset: number, search = "") =>
    (await contactRows({ id, actor_id: id, role: "owner" }, { limit: 2, offset, search })).map((row) => row.email);
  assert.deepEqual(await emails(0), ["p2@desk.io", "p1@desk.io"]);
  assert.deepEqual(await emails(2), ["p0@desk.io", "p3@desk.io"]);
  assert.deepEqual(await emails(0, "Alex"), ["p1@desk.io", "p0@desk.io"]);
});
