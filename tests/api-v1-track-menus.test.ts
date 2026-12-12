import { test } from "node:test";
import assert from "node:assert/strict";
import { testDataDir } from "./test-db";
import { inRequest } from "./request-scope";

// The app's ··· menus, PR 1 (board #501): notes, the team shortlist, team comments and moving a track to another
// callout. Each follows the website's own action, works on a team desk through the desk header, answers one
// "Not found" for anything not this desk's, has its limit, and keeps what people type as plain text.
process.env.DATA_DIR = testDataDir("ft-api-v1-track-menus-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.S3_BUCKET;
delete process.env.SCAN_URL;
delete process.env.RESEND_API_KEY;
delete process.env.VERCEL_ENV;
delete process.env.ADMIN_EMAILS;

let serial = 0;
async function account(plan = "pro") {
  const { q, now } = await import("../src/lib/db");
  const t = now();
  const n = ++serial;
  return Number((await q.get<{ id: number }>(
    "INSERT INTO users (email, password_hash, name, handle, plan, kind, tz, created_at, email_verified_at) VALUES (?, 'h', ?, ?, ?, 'dj', 'UTC', ?, ?) RETURNING id",
    `menu${n}@example.test`, `Menu ${n}`, `menuacct${n}`, plan, t, t,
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

async function track(desk: number, title: string) {
  const { q, now } = await import("../src/lib/db");
  const t = now();
  const sender = (await q.get<{ id: number }>("INSERT INTO senders (user_id, email, name, created_at) VALUES (?, ?, 'S', ?) RETURNING id", desk, `s${desk}-${Math.random()}@send.io`, t))!.id;
  return (await q.get<{ id: number }>(
    "INSERT INTO tracks (user_id, sender_id, token, title, artist, original_name, mime, size, created_at, file_key) VALUES (?, ?, ?, ?, 'A', 't.wav', 'audio/wav', 1, ?, ?) RETURNING id",
    desk, sender, `tok-${desk}-${Math.random()}`, title, t, `audio/${desk}-${Math.random()}.wav`,
  ))!.id;
}

const req = (token: string | null, route: string, { desk, body, method }: { desk?: string | number; body?: unknown; method?: string } = {}) =>
  new Request(`http://localhost${route}`, {
    method: method ?? (body === undefined ? "GET" : "POST"),
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(desk !== undefined ? { "x-floortest-desk": String(desk) } : {}),
      "content-type": "application/json",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const run = async (fn: () => Promise<Response>) => (await inRequest(new Map(), "203.0.113.71", fn, { dropAfter: true })).answer as Response;

async function signedIn(id: number) {
  const { issueAppSession } = await import("../src/lib/app-auth");
  const terms = await import("../src/app/api/v1/terms/route");
  const { accessToken } = await issueAppSession(id, "test");
  const state = await (await run(async () => terms.GET(req(accessToken, "/api/v1/terms")))).json();
  await run(async () => terms.POST(req(accessToken, "/api/v1/terms", { body: { tick: true, hash: state.hash } })));
  return accessToken;
}

type Opt = { desk?: number; body?: unknown };
const P = (id: number | string) => ({ params: Promise.resolve({ id: String(id) }) }) as never;
const note = async (tok: string, id: number | string, o: Opt = {}) =>
  run(async () => (await import("../src/app/api/v1/tracks/[id]/note/route")).POST(req(tok, `/api/v1/tracks/${id}/note`, { desk: o.desk, body: o.body ?? {} }), P(id)));
const shortlist = async (tok: string, id: number | string, o: Opt = {}) =>
  run(async () => (await import("../src/app/api/v1/tracks/[id]/shortlist/route")).POST(req(tok, `/api/v1/tracks/${id}/shortlist`, { desk: o.desk, body: {} }), P(id)));
const comments = async (tok: string, id: number | string, o: Opt = {}) =>
  run(async () => (await import("../src/app/api/v1/tracks/[id]/comments/route")).GET(req(tok, `/api/v1/tracks/${id}/comments`, { desk: o.desk }), P(id)));
const comment = async (tok: string, id: number | string, o: Opt = {}) =>
  run(async () => (await import("../src/app/api/v1/tracks/[id]/comments/route")).POST(req(tok, `/api/v1/tracks/${id}/comments`, { desk: o.desk, body: o.body ?? {} }), P(id)));
const uncomment = async (tok: string, id: number | string, o: Opt = {}) =>
  run(async () => (await import("../src/app/api/v1/comments/[id]/route")).DELETE(req(tok, `/api/v1/comments/${id}`, { desk: o.desk, method: "DELETE" }), P(id)));
const move = async (tok: string, id: number | string, o: Opt = {}) =>
  run(async () => (await import("../src/app/api/v1/tracks/[id]/move/route")).POST(req(tok, `/api/v1/tracks/${id}/move`, { desk: o.desk, body: o.body ?? {} }), P(id)));

const XSS = `<script>alert(1)</script><img src=x onerror=alert(2)>`;
const NF = { error: "Not found" };

async function collection(desk: number, name: string) {
  const { q, now } = await import("../src/lib/db");
  return (await q.get<{ id: number }>("INSERT INTO collections (user_id, name, created_at) VALUES (?, ?, ?) RETURNING id", desk, name, now()))!.id;
}

async function fill(bucket: string, key: string, n: number) {
  const { q, now } = await import("../src/lib/db");
  for (let i = 0; i < n; i++) await q.run("INSERT INTO rate_events (bucket, key, created_at) VALUES (?, ?, ?)", bucket, key, now());
}

/** An owner with a team (one member), each signed in. */
async function team() {
  await teamsOn();
  const owner = await account();
  const member = await account();
  await join(owner, member);
  return { owner, member, ownerTok: await signedIn(owner), memberTok: await signedIn(member) };
}

test("note: a member files one on the team desk as plain text; another desk's track or a bad id is Not found", async () => {
  const { q } = await import("../src/lib/db");
  const { owner, member, memberTok } = await team();
  const t = await track(owner, "Noted");
  const r = await note(memberTok, t, { desk: owner, body: { body: `  ${XSS}  ` } });
  assert.equal(r.status, 200);
  const row = await q.get<{ detail: string; actor_id: number; user_id: number }>("SELECT detail, actor_id, user_id FROM events WHERE type = 'note' AND track_id = ?", t);
  assert.deepEqual(row, { detail: XSS, actor_id: member, user_id: owner });
  // The member's own desk doesn't hold the team's track.
  assert.deepEqual(await (await note(memberTok, t, { body: { body: "x" } })).json(), NF);
  assert.equal((await note(memberTok, "01", { desk: owner, body: { body: "x" } })).status, 404);
  assert.equal((await note(memberTok, t, { desk: owner, body: { body: "   " } })).status, 400);
  assert.equal((await note(memberTok, t, { desk: owner, body: { body: 5 } })).status, 400);
  const long = await note(memberTok, t, { desk: owner, body: { body: "y".repeat(5000) } });
  assert.equal(long.status, 200);
  assert.equal((await q.get<{ n: number }>("SELECT MAX(LENGTH(detail))::int AS n FROM events WHERE type = 'note' AND track_id = ?", t))?.n, 4000);
});

test("note: 120 an hour per person on the desk, then 429", async () => {
  const { owner, member, memberTok } = await team();
  const t = await track(owner, "Busy");
  await fill("app_note", `${owner}:${member}`, 120);
  assert.equal((await note(memberTok, t, { desk: owner, body: { body: "x" } })).status, 429);
});

test("shortlist: toggles on the team desk; a desk without a team or another desk's track is Not found", async () => {
  const { owner, ownerTok, memberTok } = await team();
  const t = await track(owner, "Short");
  assert.deepEqual(await (await shortlist(memberTok, t, { desk: owner })).json(), { shortlisted: true });
  assert.deepEqual(await (await shortlist(ownerTok, t)).json(), { shortlisted: false });
  const solo = await account();
  const soloTok = await signedIn(solo);
  const mine = await track(solo, "Solo");
  assert.deepEqual(await (await shortlist(soloTok, mine)).json(), NF);
  assert.equal((await shortlist(soloTok, t)).status, 404);
  assert.equal((await shortlist(memberTok, t)).status, 404);
});

test("shortlist: its own limit, 120 an hour, then 429", async () => {
  const { owner, member, memberTok } = await team();
  const t = await track(owner, "Busy list");
  await fill("app_shortlist", `${owner}:${member}`, 120);
  assert.equal((await shortlist(memberTok, t, { desk: owner })).status, 429);
});

test("comments: team only, plain text, named fields, and who may remove which", async () => {
  const { owner, member, ownerTok, memberTok } = await team();
  const t = await track(owner, "Talk");
  assert.equal((await comment(memberTok, t, { desk: owner, body: { body: XSS } })).status, 200);
  assert.equal((await comment(ownerTok, t, { body: { body: "Owner here" } })).status, 200);
  assert.equal((await comment(memberTok, t, { desk: owner, body: { body: "  " } })).status, 400);
  const asMember = (await (await comments(memberTok, t, { desk: owner })).json()).comments;
  assert.equal(asMember.length, 2);
  assert.deepEqual(Object.keys(asMember[0]).sort(), ["author", "body", "canDelete", "createdAt", "id"]);
  assert.equal(asMember[0].body, XSS);
  const { q } = await import("../src/lib/db");
  assert.equal(asMember[0].author, (await q.get<{ name: string }>("SELECT name FROM users WHERE id = ?", member))?.name);
  assert.deepEqual(asMember.map((c: { canDelete: boolean }) => c.canDelete), [true, false]);
  const asOwner = (await (await comments(ownerTok, t)).json()).comments;
  assert.deepEqual(asOwner.map((c: { canDelete: boolean }) => c.canDelete), [true, true]);
  // The member can't remove the owner's comment: the same Not found as a missing one.
  assert.deepEqual(await (await uncomment(memberTok, asMember[1].id, { desk: owner })).json(), NF);
  assert.equal((await uncomment(memberTok, 999999, { desk: owner })).status, 404);
  // The owner may remove anyone's; a second try is Not found.
  assert.equal((await uncomment(ownerTok, asMember[0].id)).status, 200);
  assert.equal((await uncomment(ownerTok, asMember[0].id)).status, 404);
  // Off the team desk the comments aren't there.
  assert.equal((await comments(memberTok, t)).status, 404);
  assert.equal((await uncomment(memberTok, asMember[1].id)).status, 404);
});

test("comments: a desk without a team, or another desk's comment, is Not found", async () => {
  const { owner, ownerTok } = await team();
  const t = await track(owner, "Theirs");
  await comment(ownerTok, t, { body: { body: "Ours" } });
  const id = (await (await comments(ownerTok, t)).json()).comments[0].id;
  const solo = await account();
  const soloTok = await signedIn(solo);
  const mine = await track(solo, "Solo talk");
  assert.equal((await comments(soloTok, mine)).status, 404);
  assert.equal((await comment(soloTok, mine, { body: { body: "x" } })).status, 404);
  assert.equal((await comments(soloTok, t)).status, 404);
  assert.equal((await uncomment(soloTok, id)).status, 404);
  // Another team's owner can't remove this desk's comment.
  const other = await team();
  assert.equal((await uncomment(other.ownerTok, id)).status, 404);
});

test("comments: the website's limit on the person, checked before the text, then 429", async () => {
  const { owner, member, memberTok } = await team();
  const t = await track(owner, "Chatty");
  await fill("comment", String(member), 120);
  assert.equal((await comment(memberTok, t, { desk: owner, body: {} })).status, 429);
});

test("comments: a team admin with two-step may remove a member's comment; without two-step only their own", async () => {
  const { q } = await import("../src/lib/db");
  await teamsOn();
  // A plan with seats for the owner, a member and an admin.
  const owner = await account("team");
  const member = await account();
  const admin = await account();
  await join(owner, member);
  await join(owner, admin, "admin");
  const memberTok = await signedIn(member);
  const adminTok = await signedIn(admin);
  const t = await track(owner, "Admin talk");
  await comment(memberTok, t, { desk: owner, body: { body: "Member here" } });
  const id = (await (await comments(adminTok, t, { desk: owner })).json()).comments[0].id;
  // No two-step yet: an admin acts as a member here.
  assert.deepEqual((await (await comments(adminTok, t, { desk: owner })).json()).comments[0].canDelete, false);
  assert.equal((await uncomment(adminTok, id, { desk: owner })).status, 404);
  await q.run("UPDATE users SET totp_enabled_at = ? WHERE id = ?", Date.now(), admin);
  assert.deepEqual((await (await comments(adminTok, t, { desk: owner })).json()).comments[0].canDelete, true);
  assert.equal((await uncomment(adminTok, id, { desk: owner })).status, 200);
});

test("move: to another of the desk's callouts, together with its activity line; another desk's callout is Not found", async () => {
  const { q } = await import("../src/lib/db");
  const { owner, memberTok } = await team();
  const t = await track(owner, "Mover");
  const a = await collection(owner, "Promo");
  const b = await collection(owner, "Club");
  const r = await move(memberTok, t, { desk: owner, body: { collectionId: a } });
  assert.deepEqual(await r.json(), { ok: true, moved: true });
  assert.equal((await q.get<{ c: number }>("SELECT collection_id AS c FROM tracks WHERE id = ?", t))?.c, a);
  assert.equal((await q.get<{ n: number }>("SELECT COUNT(*)::int AS n FROM events WHERE type = 'moved' AND track_id = ?", t))?.n, 1);
  assert.deepEqual(await (await move(memberTok, t, { desk: owner, body: { collectionId: a } })).json(), { ok: true, moved: false });
  assert.equal((await q.get<{ n: number }>("SELECT COUNT(*)::int AS n FROM events WHERE type = 'moved' AND track_id = ?", t))?.n, 1);
  const elsewhere = await collection(await account(), "Not yours");
  assert.deepEqual(await (await move(memberTok, t, { desk: owner, body: { collectionId: elsewhere } })).json(), NF);
  assert.equal((await move(memberTok, t, { desk: owner, body: { collectionId: 999999 } })).status, 404);
  assert.equal((await move(memberTok, t, { desk: owner, body: { collectionId: String(b) } })).status, 404);
  for (const collectionId of [0, -1, 1.5, null, true, [b]]) assert.equal((await move(memberTok, t, { desk: owner, body: { collectionId } })).status, 404, `collectionId ${JSON.stringify(collectionId)}`);
  assert.equal((await move(memberTok, t, { body: { collectionId: b } })).status, 404);
  assert.equal((await q.get<{ c: number }>("SELECT collection_id AS c FROM tracks WHERE id = ?", t))?.c, a);
});

test("move: 300 an hour per person on the desk, then 429", async () => {
  const { owner, member, memberTok } = await team();
  const t = await track(owner, "Moving lots");
  const a = await collection(owner, "Promo");
  await fill("app_move", `${owner}:${member}`, 300);
  assert.equal((await move(memberTok, t, { desk: owner, body: { collectionId: a } })).status, 429);
});

test("signed out, every menu route is 401", async () => {
  const t = await track(await account(), "Anyone");
  for (const r of [await note("", t), await shortlist("", t), await comments("", t), await comment("", t), await uncomment("", 1), await move("", t)]) assert.equal(r.status, 401);
});

test("a deleted track is Not found on every menu route", async () => {
  const { q, now } = await import("../src/lib/db");
  const { owner, memberTok } = await team();
  const t = await track(owner, "Gone");
  const c = await collection(owner, "Promo");
  assert.equal((await comment(memberTok, t, { desk: owner, body: { body: "Before it went" } })).status, 200);
  const said = (await (await comments(memberTok, t, { desk: owner })).json()).comments[0].id;
  await q.run("UPDATE tracks SET deleted_at = ? WHERE id = ?", now(), t);
  for (const r of [
    await note(memberTok, t, { desk: owner, body: { body: "x" } }),
    await shortlist(memberTok, t, { desk: owner }),
    await comments(memberTok, t, { desk: owner }),
    await comment(memberTok, t, { desk: owner, body: { body: "x" } }),
    await move(memberTok, t, { desk: owner, body: { collectionId: c } }),
    await uncomment(memberTok, said, { desk: owner }),
  ])
    assert.equal(r.status, 404);
  assert.equal((await q.get<{ n: number }>("SELECT COUNT(*)::int AS n FROM track_comments WHERE id = ?", said))?.n, 1, "the comment stays");
});

test("note: a copy added from Projects is Not found, as the website shows no note box on it", async () => {
  const { q } = await import("../src/lib/db");
  const { owner, ownerTok } = await team();
  const t = await track(owner, "From projects");
  await q.run("UPDATE tracks SET project_track_id = 1 WHERE id = ?", t);
  assert.deepEqual(await (await note(ownerTok, t, { body: { body: "x" } })).json(), NF);
  assert.equal((await q.get<{ n: number }>("SELECT COUNT(*)::int AS n FROM events WHERE type = 'note' AND track_id = ?", t))?.n, 0);
});

test("comments: cut to 1000 characters", async () => {
  const { owner, ownerTok } = await team();
  const t = await track(owner, "Long talk");
  assert.equal((await comment(ownerTok, t, { body: { body: "z".repeat(1500) } })).status, 200);
  assert.equal((await (await comments(ownerTok, t)).json()).comments[0].body.length, 1000);
});

test("comments: the person's own comment on another desk can't be removed through this desk", async () => {
  const { q } = await import("../src/lib/db");
  await teamsOn();
  const a = await account();
  const b = await account();
  const member = await account();
  await join(a, member);
  await join(b, member);
  const tok = await signedIn(member);
  const onB = await track(b, "Desk B");
  await comment(tok, onB, { desk: b, body: { body: "Mine on B" } });
  const id = (await (await comments(tok, onB, { desk: b })).json()).comments[0].id;
  assert.deepEqual(await (await uncomment(tok, id, { desk: a })).json(), NF);
  assert.equal((await q.get<{ n: number }>("SELECT COUNT(*)::int AS n FROM track_comments WHERE id = ?", id))?.n, 1);
  assert.equal((await uncomment(tok, id, { desk: b })).status, 200);
});

test("comments: removing has its own limit, 120 an hour, then 429", async () => {
  const { owner, member, memberTok } = await team();
  const t = await track(owner, "Busy removing");
  await comment(memberTok, t, { desk: owner, body: { body: "x" } });
  const id = (await (await comments(memberTok, t, { desk: owner })).json()).comments[0].id;
  await fill("app_comment_delete", `${owner}:${member}`, 120);
  assert.equal((await uncomment(memberTok, id, { desk: owner })).status, 429);
});

test("move: another desk's track is Not found even to a callout of this desk", async () => {
  const { q } = await import("../src/lib/db");
  const { owner, memberTok } = await team();
  const mine = await collection(owner, "Promo");
  const elsewhere = await track(await account(), "Not this desk");
  assert.deepEqual(await (await move(memberTok, elsewhere, { desk: owner, body: { collectionId: mine } })).json(), NF);
  assert.equal((await q.get<{ c: number | null }>("SELECT collection_id AS c FROM tracks WHERE id = ?", elsewhere))?.c ?? null, null);
});

test("comments: 600 reads an hour per person on the desk, then 429", async () => {
  const { owner, member, memberTok } = await team();
  const t = await track(owner, "Busy");
  await fill("app_comments_read", `${owner}:${member}`, 599);
  assert.equal((await comments(memberTok, t, { desk: owner })).status, 200, "the 600th read is allowed");
  assert.equal((await comments(memberTok, t, { desk: owner })).status, 429);
});

test("every menu route asks for the current Terms first (403 termsNeeded)", async () => {
  const { issueAppSession } = await import("../src/lib/app-auth");
  const me = await account();
  const t = await track(me, "Unticked");
  const c = await collection(me, "Promo");
  // Signed in, but the Terms were never ticked.
  const { accessToken: fresh } = await issueAppSession(me, "test-no-terms");
  for (const r of [
    await note(fresh, t, { body: { body: "x" } }),
    await shortlist(fresh, t),
    await comments(fresh, t),
    await comment(fresh, t, { body: { body: "x" } }),
    await uncomment(fresh, 1),
    await move(fresh, t, { body: { collectionId: c } }),
  ]) {
    assert.equal(r.status, 403);
    assert.deepEqual(await r.json(), { error: "Accept the Terms to continue.", termsNeeded: true });
  }
});

test("move: a copy added from Projects can be moved, as the website shows Move on it (only the note box is hidden)", async () => {
  const { q } = await import("../src/lib/db");
  const { owner, ownerTok } = await team();
  const t = await track(owner, "From projects");
  const c = await collection(owner, "Promo");
  await q.run("UPDATE tracks SET project_track_id = 1 WHERE id = ?", t);
  assert.deepEqual(await (await move(ownerTok, t, { body: { collectionId: c } })).json(), { ok: true, moved: true });
});
