import { test } from "node:test";
import assert from "node:assert/strict";
import { testDataDir } from "./test-db";
import { inRequest } from "./request-scope";

// Team notes, part 3 (board #505, spec v3 §5): the bell's "New team note on {place}" line (push lines "Both ok", owner
// via the hub, 10 Dec: the title and where only, never the note's text or who wrote it), its notification choice, and
// the website's Notes sheet actions on a callout, a project and a project track.
process.env.DATA_DIR = testDataDir("ft-team-notes-web-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.S3_BUCKET;
delete process.env.SCAN_URL;
delete process.env.RESEND_API_KEY;
delete process.env.VERCEL_ENV;
delete process.env.ADMIN_EMAILS;

let serial = 0;
async function account() {
  const { q, now } = await import("../src/lib/db");
  const t = now();
  const n = ++serial;
  return Number((await q.get<{ id: number }>(
    "INSERT INTO users (email, password_hash, name, handle, plan, kind, tz, created_at, email_verified_at, totp_enabled_at) VALUES (?, 'h', ?, ?, 'free', 'dj', 'UTC', ?, ?, ?) RETURNING id",
    `tw${n}@example.test`, `Person ${n}`, `twacct${n}`, t, t, t,
  ))!.id);
}

async function join(team: number, person: number) {
  const { q, now } = await import("../src/lib/db");
  await q.run("INSERT INTO account_members (account_id, user_id, role, created_at) VALUES (?, ?, 'member', ?)", team, person, now() - 60_000);
}

async function targets(desk: number) {
  const { q, now } = await import("../src/lib/db");
  const t = now();
  const callout = (await q.get<{ id: number }>("INSERT INTO collections (user_id, name, created_at) VALUES (?, 'Winter callout', ?) RETURNING id", desk, t))!.id;
  const project = (await q.get<{ id: number }>("INSERT INTO library_folders (user_id, name, created_at) VALUES (?, 'Album', ?) RETURNING id", desk, t))!.id;
  const projectTrack = (await q.get<{ id: number }>(
    "INSERT INTO library_tracks (user_id, title, file_key, mime, size, folder_id, created_at) VALUES (?, 'Demo', ?, 'audio/wav', 1, ?, ?) RETURNING id",
    desk, `lib/${desk}-${Math.random()}.wav`, project, t,
  ))!.id;
  return { callout: Number(callout), project: Number(project), projectTrack: Number(projectTrack) };
}

/** The desk as one person on it sees it: the owner's own, or a teammate's seat. */
async function deskAs(desk: number, person: number, role: "owner" | "member") {
  const { q } = await import("../src/lib/db");
  const row = await q.get<Record<string, unknown>>("SELECT * FROM users WHERE id = ?", desk);
  return { ...row, id: desk, actor_id: person, role } as never as import("../src/lib/db").User;
}

test("bell: a teammate's note shows to the others as the title and place only, never its text or author", async () => {
  const { addNote } = await import("../src/lib/team-notes");
  const { notificationsFor } = await import("../src/lib/notifications");
  const owner = await account();
  const mate = await account();
  await join(owner, mate);
  const t = await targets(owner);
  const asMate = await deskAs(owner, mate, "member");
  await addNote(asMate, { kind: "callout", id: t.callout }, "Secret thoughts on the callout");
  await addNote(asMate, { kind: "projectTrack", id: t.projectTrack }, "Secret thoughts on the demo");

  const items = (await notificationsFor(await deskAs(owner, owner, "owner"))).items.filter((i) => i.id.startsWith("n"));
  assert.deepEqual(items.map((i) => i.title).sort(), ["New team note on Demo", "New team note on Winter callout"]);
  const callout = items.find((i) => i.title.endsWith("Winter callout"))!;
  assert.equal(callout.href, `/dashboard/collections/${t.callout}`);
  assert.equal(callout.detail, "Callout");
  const track = items.find((i) => i.title.endsWith("Demo"))!;
  assert.equal(track.href, `/dashboard/projects/${t.project}`);
  assert.equal(track.detail, "Project track");
  const text = JSON.stringify(items);
  assert.ok(!text.includes("Secret"), "the note's text never reaches the bell");
  assert.ok(!text.includes("Person"), "nor who wrote it");

  // The author doesn't get their own notes.
  const mine = (await notificationsFor(asMate)).items.filter((i) => i.id.startsWith("n"));
  assert.equal(mine.length, 0);
});

test("bell: team notes can be turned off like any other kind, and the n cursor pages", async () => {
  const { addNote } = await import("../src/lib/team-notes");
  const { notificationsFor } = await import("../src/lib/notifications");
  const { saveChoices, choicesFor } = await import("../src/lib/notification-prefs");
  const { parseCursor } = await import("../src/lib/bell-cursor");
  const owner = await account();
  const mate = await account();
  await join(owner, mate);
  const t = await targets(owner);
  await addNote(await deskAs(owner, mate, "member"), { kind: "project", id: t.project }, "Mix it louder");
  const titles = async () => (await notificationsFor(await deskAs(owner, owner, "owner"))).items.map((i) => i.title);
  assert.equal((await choicesFor(owner)).team_notes, "in_app");
  assert.ok((await titles()).includes("New team note on Album"));
  await saveChoices(owner, { team_notes: "off" });
  assert.ok(!(await titles()).includes("New team note on Album"));
  await saveChoices(owner, { team_notes: "in_app" });
  assert.ok((await titles()).includes("New team note on Album"));
  assert.deepEqual(parseCursor("1700000000000.n.5"), { at: 1700000000000, ns: "n", id: 5 });
});

test("bell: another desk's notes never show", async () => {
  const { addNote } = await import("../src/lib/team-notes");
  const { notificationsFor } = await import("../src/lib/notifications");
  const a = await account();
  const b = await account();
  const bMate = await account();
  await join(b, bMate);
  const tb = await targets(b);
  await addNote(await deskAs(b, bMate, "member"), { kind: "callout", id: tb.callout }, "B only");
  const items = (await notificationsFor(await deskAs(a, a, "owner"))).items.filter((i) => i.id.startsWith("n"));
  assert.equal(items.length, 0);
});

async function signedIn(id: number) {
  const { createSession } = await import("../src/lib/auth");
  const { recordAcceptance } = await import("../src/lib/terms-record");
  await recordAcceptance({ userId: id, email: `tw-terms-${id}@example.test` }, `Person ${id}`);
  const jar = new Map<string, string>();
  await inRequest(jar, "203.0.113.74", () => createSession(id));
  return jar;
}

test("website Notes sheet: read, add and delete on a callout, a project and a project track; another desk's is Not found", async () => {
  const actions = await import("../src/app/dashboard/actions/notes");
  const me = await account();
  const other = await account();
  const t = await targets(me);
  const theirs = await targets(other);
  const jar = await signedIn(me);
  const act = async <T,>(fn: () => Promise<T>) => (await inRequest(jar, "203.0.113.74", fn, { dropAfter: true })).answer as T;

  for (const kind of ["callout", "project", "projectTrack"] as const) {
    assert.equal(await act(() => actions.addTeamNote(kind, t[kind], "   ")), "Write something first.");
    assert.equal(await act(() => actions.addTeamNote(kind, t[kind], `<b>${kind}</b> note`)), null);
    const list = await act(() => actions.teamNotesFor(kind, t[kind]));
    assert.ok(list);
    assert.equal(list.solo, true, "a desk with no team: the person's own notes");
    assert.equal(list.notes.length, 1);
    assert.equal(list.notes[0].body, `<b>${kind}</b> note`, "kept as plain text");
    assert.equal(list.notes[0].canDelete, true);
    assert.deepEqual(Object.keys(list.notes[0]).sort(), ["author", "body", "canDelete", "createdAt", "id"]);

    // Another desk's target, a missing one and a bad kind all answer the same.
    assert.equal(await act(() => actions.teamNotesFor(kind, theirs[kind])), null);
    assert.equal(await act(() => actions.addTeamNote(kind, theirs[kind], "sneaky")), "Not found");
    assert.equal(await act(() => actions.teamNotesFor(kind, 987654321)), null);

    await act(() => actions.deleteTeamNote(list.notes[0].id));
    assert.equal((await act(() => actions.teamNotesFor(kind, t[kind])))!.notes.length, 0);
  }
  assert.equal(await act(() => actions.teamNotesFor("nope" as never, t.callout)), null);
  assert.equal(await act(() => actions.addTeamNote("nope" as never, t.callout, "x")), "Not found");

  // Deleting another desk's note changes nothing.
  const { addNote } = await import("../src/lib/team-notes");
  await addNote(await deskAs(other, other, "owner"), { kind: "callout", id: theirs.callout }, "Keep me");
  const { q } = await import("../src/lib/db");
  const theirNote = (await q.get<{ id: number }>("SELECT id FROM team_notes WHERE account_id = ?", other))!.id;
  await act(() => actions.deleteTeamNote(theirNote));
  assert.ok(await q.get("SELECT 1 FROM team_notes WHERE id = ?", theirNote));
});

test("website Notes sheet: with a teammate on the desk, the faint line is the team one", async () => {
  const actions = await import("../src/app/dashboard/actions/notes");
  const me = await account();
  const mate = await account();
  await join(me, mate);
  const t = await targets(me);
  const jar = await signedIn(me);
  const list = (await inRequest(jar, "203.0.113.74", () => actions.teamNotesFor("callout", t.callout), { dropAfter: true })).answer as { solo: boolean };
  assert.equal(list.solo, false);
});

test("bell: a teammate added later gets no line for notes written before they joined", async () => {
  const { q, now } = await import("../src/lib/db");
  const { addNote } = await import("../src/lib/team-notes");
  const { notificationsFor } = await import("../src/lib/notifications");
  const owner = await account();
  const t = await targets(owner);
  await addNote(await deskAs(owner, owner, "owner"), { kind: "callout", id: t.callout }, "Before you joined");
  const late = await account();
  await q.run("INSERT INTO account_members (account_id, user_id, role, created_at) VALUES (?, ?, 'member', ?)", owner, late, now() + 1000);
  const items = (await notificationsFor(await deskAs(owner, late, "member"))).items.filter((i) => i.id.startsWith("n"));
  assert.equal(items.length, 0);
});
