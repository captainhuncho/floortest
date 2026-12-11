import { test } from "node:test";
import assert from "node:assert/strict";
import { testDataDir } from "./test-db";
import { inRequest } from "./request-scope";

// Team notes on a callout, a project and a project track (board #505, spec v2 §5) and withdrawing a waiting reply,
// with Safety's rules (11 Dec): a removed person gets 409 deskGone on every route; their notes stay as "Former
// teammate" with no identifying field; only the owner and admins delete those; a re-added person can't delete old ones.
process.env.DATA_DIR = testDataDir("ft-api-v1-team-notes-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.S3_BUCKET;
delete process.env.SCAN_URL;
delete process.env.RESEND_API_KEY;
delete process.env.VERCEL_ENV;
delete process.env.ADMIN_EMAILS;

let serial = 0;
async function account(plan = "free") {
  const { q, now } = await import("../src/lib/db");
  const t = now();
  const n = ++serial;
  return Number((await q.get<{ id: number }>(
    "INSERT INTO users (email, password_hash, name, handle, plan, kind, tz, created_at, email_verified_at, totp_enabled_at) VALUES (?, 'h', ?, ?, ?, 'dj', 'UTC', ?, ?, ?) RETURNING id",
    `tn${n}@example.test`, `Teammate ${n}`, `tnacct${n}`, plan, t, t, t,
  ))!.id);
}

async function teamsOn() {
  const { q, now } = await import("../src/lib/db");
  await q.run("INSERT INTO switches (key, on_, updated_at) VALUES ('teams', 1, ?) ON CONFLICT (key) DO UPDATE SET on_ = 1", now());
}

async function join(team: number, person: number, role: "member" | "admin" = "member", at?: number) {
  const { q, now } = await import("../src/lib/db");
  await q.run("INSERT INTO account_members (account_id, user_id, role, created_at) VALUES (?, ?, ?, ?)", team, person, role, at ?? now());
}

async function targets(desk: number) {
  const { q, now } = await import("../src/lib/db");
  const t = now();
  const callout = (await q.get<{ id: number }>("INSERT INTO collections (user_id, name, created_at) VALUES (?, 'Callout', ?) RETURNING id", desk, t))!.id;
  const project = (await q.get<{ id: number }>("INSERT INTO library_folders (user_id, name, created_at) VALUES (?, 'Album', ?) RETURNING id", desk, t))!.id;
  const projectTrack = (await q.get<{ id: number }>(
    "INSERT INTO library_tracks (user_id, title, file_key, mime, size, folder_id, created_at) VALUES (?, 'Demo', ?, 'audio/wav', 1, ?, ?) RETURNING id",
    desk, `lib/${desk}-${Math.random()}.wav`, project, t,
  ))!.id;
  return { callout, project, projectTrack };
}

const req = (token: string, route: string, { desk, body, method }: { desk?: number; body?: unknown; method?: string } = {}) =>
  new Request(`http://localhost${route}`, {
    method: method ?? (body === undefined ? "GET" : "POST"),
    headers: { authorization: `Bearer ${token}`, ...(desk !== undefined ? { "x-floortest-desk": String(desk) } : {}), "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const run = async (fn: () => Promise<Response>) => (await inRequest(new Map(), "203.0.113.73", fn, { dropAfter: true })).answer as Response;

async function signedIn(id: number) {
  const { issueAppSession } = await import("../src/lib/app-auth");
  const terms = await import("../src/app/api/v1/terms/route");
  const { accessToken } = await issueAppSession(id, "test");
  const state = await (await run(async () => terms.GET(req(accessToken, "/api/v1/terms")))).json();
  await run(async () => terms.POST(req(accessToken, "/api/v1/terms", { body: { tick: true, hash: state.hash } })));
  return accessToken;
}

type Kind = "callout" | "project" | "projectTrack";
const ROUTE = {
  callout: { mod: () => import("../src/app/api/v1/collections/[id]/notes/route"), path: (id: number) => `/api/v1/collections/${id}/notes`, key: "id" },
  project: { mod: () => import("../src/app/api/v1/projects/[id]/notes/route"), path: (id: number) => `/api/v1/projects/${id}/notes`, key: "id" },
  projectTrack: { mod: () => import("../src/app/api/v1/projects/tracks/[trackId]/notes/route"), path: (id: number) => `/api/v1/projects/tracks/${id}/notes`, key: "trackId" },
} as const;
const ctx = (kind: Kind, id: number | string) => ({ params: Promise.resolve({ [ROUTE[kind].key]: String(id) }) }) as never;

async function read(kind: Kind, token: string, desk: number, id: number) {
  const m = await ROUTE[kind].mod();
  return run(async () => m.GET(req(token, ROUTE[kind].path(id), { desk }), ctx(kind, id)));
}
async function write(kind: Kind, token: string, desk: number, id: number, text: unknown) {
  const m = await ROUTE[kind].mod();
  return run(async () => m.POST(req(token, ROUTE[kind].path(id), { desk, body: { body: text } }), ctx(kind, id)));
}
async function del(token: string, desk: number, id: number) {
  const m = await import("../src/app/api/v1/notes/[id]/route");
  return run(async () => m.DELETE(req(token, `/api/v1/notes/${id}`, { desk, method: "DELETE" }), { params: Promise.resolve({ id: String(id) }) } as never));
}

async function teamDesk() {
  await teamsOn();
  const owner = await account("team");
  const admin = await account();
  const member = await account();
  const other = await account();
  await join(owner, admin, "admin");
  await join(owner, member);
  await join(owner, other);
  return { owner, admin, member, other, ...(await targets(owner)) };
}

for (const kind of ["callout", "project", "projectTrack"] as const) {
  test(`${kind}: the team reads and writes notes, newest first, by name only`, async () => {
    const d = await teamDesk();
    const id = d[kind];
    const [tm, to] = [await signedIn(d.member), await signedIn(d.other)];
    assert.equal((await write(kind, tm, d.owner, id, "  first  ")).status, 200);
    assert.equal((await write(kind, to, d.owner, id, "second <script>x</script>")).status, 200);
    assert.equal((await write(kind, tm, d.owner, id, "   ")).status, 400);
    const res = await (await read(kind, tm, d.owner, id)).json();
    assert.equal(res.notes.length, 2);
    assert.deepEqual(res.notes.map((n: { body: string }) => n.body), ["second <script>x</script>", "first"], "plain text, trimmed, newest first");
    assert.deepEqual(Object.keys(res.notes[0]).sort(), ["author", "body", "canDelete", "createdAt", "id"]);
    assert.ok(!JSON.stringify(res).includes("@"), "no email");
    assert.deepEqual(res.notes.map((n: { canDelete: boolean }) => n.canDelete), [false, true], "a Member deletes only their own");
    const max = kind === "projectTrack" ? 4000 : 1000;
    await write(kind, tm, d.owner, id, "x".repeat(max + 50));
    const longest = (await (await read(kind, tm, d.owner, id)).json()).notes[0].body;
    assert.equal(longest.length, max);
  });

  test(`${kind}: another desk's, a missing one and bad ids are not found`, async () => {
    const a = await teamDesk();
    const b = await teamDesk();
    const tb = await signedIn(b.member);
    assert.equal((await read(kind, tb, b.owner, a[kind])).status, 404);
    assert.equal((await write(kind, tb, b.owner, a[kind], "hijack")).status, 404);
    for (const bad of ["0", "01", "1e3", "x"]) {
      const m = await ROUTE[kind].mod();
      const res = await run(async () => m.GET(req(tb, `/api/v1/notes-probe/${bad}`, { desk: b.owner }), ctx(kind, bad)));
      assert.equal(res.status, 404, bad);
    }
  });
}

test("delete: the author their own, the owner and admins any, nobody else; another desk's is not found", async () => {
  const { q } = await import("../src/lib/db");
  const d = await teamDesk();
  const [tm, to, ta] = [await signedIn(d.member), await signedIn(d.other), await signedIn(d.admin)];
  await write("callout", tm, d.owner, d.callout, "mine");
  await write("callout", tm, d.owner, d.callout, "admin removes this");
  const [n2, n1] = (await (await read("callout", tm, d.owner, d.callout)).json()).notes;
  assert.equal((await del(to, d.owner, n1.id)).status, 404, "not another Member's");
  assert.equal((await del(tm, d.owner, n1.id)).status, 200);
  assert.equal((await del(ta, d.owner, n2.id)).status, 200);
  const e = await teamDesk();
  await write("project", await signedIn(e.member), e.owner, e.project, "desk E");
  const eid = (await q.get<{ id: number }>("SELECT id FROM team_notes WHERE account_id = ?", e.owner))!.id;
  assert.equal((await del(ta, d.owner, eid)).status, 404, "an admin on desk D can't reach desk E");
});

test("a removed teammate: 409 on every route; notes stay as Former teammate; only owner and admin delete; re-added can't", async () => {
  const { q, now } = await import("../src/lib/db");
  const d = await teamDesk();
  const tm = await signedIn(d.member);
  for (const kind of ["callout", "project", "projectTrack"] as const) await write(kind, tm, d.owner, d[kind], `left behind on ${kind}`);
  const ids = (await q.all<{ id: number }>("SELECT id FROM team_notes WHERE account_id = ? ORDER BY id", d.owner)).map((r) => Number(r.id));
  await q.run("DELETE FROM account_members WHERE account_id = ? AND user_id = ?", d.owner, d.member);

  for (const kind of ["callout", "project", "projectTrack"] as const) {
    for (const res of [await read(kind, tm, d.owner, d[kind]), await write(kind, tm, d.owner, d[kind], "after")]) {
      assert.equal(res.status, 409, kind);
      assert.equal((await res.json()).deskGone, true);
    }
  }
  assert.equal((await del(tm, d.owner, ids[0])).status, 409);
  const withdraw = await import("../src/app/api/v1/replies/[id]/withdraw/route");
  assert.equal((await run(async () => withdraw.POST(req(tm, "/api/v1/replies/1/withdraw", { desk: d.owner, body: {} }), { params: Promise.resolve({ id: "1" }) } as never))).status, 409);

  const memberName = (await q.get<{ name: string }>("SELECT name FROM users WHERE id = ?", d.member))!.name;
  const to = await signedIn(d.other);
  const seen = await (await read("callout", to, d.owner, d.callout)).json();
  assert.equal(seen.notes[0].author, "Former teammate");
  assert.equal(seen.notes[0].canDelete, false);
  assert.ok(!JSON.stringify(seen).includes(memberName));
  assert.equal((await del(to, d.owner, ids[0])).status, 404, "another Member can't");
  const towner = await signedIn(d.owner);
  assert.equal((await (await read("callout", towner, d.owner, d.callout)).json()).notes[0].canDelete, true);
  assert.equal((await del(towner, d.owner, ids[0])).status, 200, "the owner can");

  // Re-added later: sees the desk as a new member; old notes stay Former teammate and aren't theirs to delete.
  await join(d.owner, d.member, "member", now() + 1000);
  const again = await (await read("project", tm, d.owner, d.project)).json();
  assert.equal(again.notes[0].author, "Former teammate");
  assert.equal(again.notes[0].canDelete, false);
  assert.equal((await del(tm, d.owner, ids[1])).status, 404);
});

test("withdraw: the author withdraws their own waiting reply once; nobody else can", async () => {
  const { q, now } = await import("../src/lib/db");
  const { setReplyApproval } = await import("../src/lib/account-members");
  const d = await teamDesk();
  await setReplyApproval({ id: d.owner, role: "owner", totp_enabled_at: now() }, true, d.admin);
  const sender = (await q.get<{ id: number }>("INSERT INTO senders (user_id, email, name, created_at) VALUES (?, 's@send.io', 'Sam', ?) RETURNING id", d.owner, now()))!.id;
  const held = (await q.get<{ id: number }>(
    "INSERT INTO held_replies (account_id, author_id, sender_id, track_id, body, created_at) VALUES (?, ?, ?, NULL, 'please wait', ?) RETURNING id",
    d.owner, d.member, sender, now(),
  ))!.id;
  const withdraw = await import("../src/app/api/v1/replies/[id]/withdraw/route");
  const go = (token: string) => run(async () => withdraw.POST(req(token, `/api/v1/replies/${held}/withdraw`, { desk: d.owner, body: {} }), { params: Promise.resolve({ id: String(held) }) } as never));
  assert.equal((await go(await signedIn(d.other))).status, 404);
  assert.equal((await go(await signedIn(d.admin))).status, 404, "an approver can turn it down, not withdraw it");
  const tm = await signedIn(d.member);
  assert.deepEqual(await (await go(tm)).json(), { status: "withdrawn" });
  assert.equal((await go(tm)).status, 404, "once");
  assert.equal((await q.get<{ s: string }>("SELECT status AS s FROM held_replies WHERE id = ?", held))!.s, "withdrawn");
  const list = await import("../src/app/api/v1/replies/route");
  const mine = await (await run(async () => list.GET(req(tm, "/api/v1/replies", { desk: d.owner })))).json();
  assert.equal(mine.waiting.length, 0);
});

test("the collection read carries the callout's note count", async () => {
  const d = await teamDesk();
  const tm = await signedIn(d.member);
  await write("callout", tm, d.owner, d.callout, "one");
  await write("callout", tm, d.owner, d.callout, "two");
  const coll = await import("../src/app/api/v1/collections/[id]/route");
  const res = await (await run(async () => coll.GET(req(tm, `/api/v1/collections/${d.callout}`, { desk: d.owner }), { params: Promise.resolve({ id: String(d.callout) }) } as never))).json();
  assert.equal(res.notes, 2);
});

test("database rules: a Member can't delete a teammate's note even with a raw delete; a note can't point at another desk's target; NUL is dropped", async () => {
  const { asPerson, q, now } = await import("../src/lib/db");
  const { addNote, notesOn } = await import("../src/lib/team-notes");
  await teamsOn();
  const owner = await account("team");
  const a = await account();
  const b = await account();
  const other = await account();
  await join(owner, a);
  await join(owner, b);
  const t = await targets(owner);
  const theirs = await targets(other);
  const deskA = { id: owner, role: "member" as const, actor_id: a };
  const deskB = { id: owner, role: "member" as const, actor_id: b };
  await addNote(deskA, { kind: "callout", id: t.callout }, "A's note");
  const id = (await q.get<{ id: number }>("SELECT id FROM team_notes WHERE account_id = ? AND author_id = ?", owner, a))!.id;

  // B, a Member, bypasses deleteNote: the policy still refuses.
  await asPerson(b, () => q.run("DELETE FROM team_notes WHERE id = ?", id));
  assert.ok(await q.get("SELECT 1 FROM team_notes WHERE id = ?", id), "a Member's raw delete removes nothing");
  // The author may.
  await asPerson(a, () => q.run("DELETE FROM team_notes WHERE id = ?", id));
  assert.equal(await q.get("SELECT 1 FROM team_notes WHERE id = ?", id), undefined);

  // A note on this desk naming another desk's callout is refused by the database.
  await assert.rejects(
    asPerson(b, () => q.run("INSERT INTO team_notes (account_id, collection_id, body, created_at) VALUES (?,?,?,?)", owner, theirs.callout, "x", now())),
    /not on this desk/,
  );

  // A NUL in the text is dropped, so the note saves rather than failing.
  assert.equal(await addNote(deskB, { kind: "project", id: t.project }, "mix\u0000 louder"), true);
  assert.equal((await notesOn(deskB, { kind: "project", id: t.project }))[0].body, "mix louder");
  assert.equal(await addNote(deskB, { kind: "project", id: t.project }, "\u0000"), false);
});
