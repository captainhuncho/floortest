import { test } from "node:test";
import assert from "node:assert/strict";
import { testDataDir } from "./test-db";
import { inRequest } from "./request-scope";

// A collection read in the app carries the team marks the website shows in Review Together: whether the desk has a
// team, who shortlisted each track (a display name only) and how many team comments it has.
process.env.DATA_DIR = testDataDir("ft-api-v1-coll-team-");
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
    `ct${n}@example.test`, `Teammate ${n}`, `ctacct${n}`, plan, t, t,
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


async function collection(desk: number, ...titles: string[]) {
  const { q, now } = await import("../src/lib/db");
  const c = (await q.get<{ id: number }>("INSERT INTO collections (user_id, name, created_at) VALUES (?, 'Promo', ?) RETURNING id", desk, now()))!.id;
  const ids: number[] = [];
  for (const title of titles) {
    const id = await track(desk, title);
    await q.run("UPDATE tracks SET collection_id = ? WHERE id = ?", c, id);
    ids.push(id);
  }
  return { c, ids };
}

const open = async (token: string, id: number, desk?: number) =>
  run(async () => (await import("../src/app/api/v1/collections/[id]/route")).GET(req(token, `/api/v1/collections/${id}`, { desk }), { params: Promise.resolve({ id: String(id) }) }));

async function nameOf(id: number) {
  const { q } = await import("../src/lib/db");
  return (await q.get<{ name: string }>("SELECT name FROM users WHERE id = ?", id))!.name;
}

test("a desk without a team: team false, shortlistedBy null, comments 0, even with marks left from an old team", async () => {
  const { q } = await import("../src/lib/db");
  const { addComment, toggleShortlist } = await import("../src/lib/team");
  await teamsOn();
  const me = await account("team");
  const gone = await account();
  await join(me, gone);
  const { c, ids } = await collection(me, "Solo");
  await toggleShortlist(gone, { id: ids[0] });
  await addComment(gone, { id: ids[0] }, "Old note");
  await q.run("DELETE FROM account_members WHERE account_id = ? AND user_id = ?", me, gone);
  const r = await open(await signedIn(me), c);
  assert.equal(r.status, 200);
  const body = await r.json();
  assert.equal(body.team, false);
  assert.deepEqual(body.tracks.map((t: { id: number; shortlistedBy: unknown; comments: unknown }) => [t.id, t.shortlistedBy, t.comments]), [[ids[0], null, 0]]);
});

test("on the team desk (X-FloorTest-Desk), a member sees who shortlisted and the comment count, names only", async () => {
  const { addComment, toggleShortlist } = await import("../src/lib/team");
  await teamsOn();
  const owner = await account("team");
  const member = await account();
  const other = await account();
  await join(owner, member);
  await join(owner, other);
  const { c, ids } = await collection(owner, "Marked", "Plain");
  await toggleShortlist(other, { id: ids[0] });
  await addComment(member, { id: ids[0] }, "Strong drop");
  await addComment(other, { id: ids[0] }, "Agree");
  const r = await open(await signedIn(member), c, owner);
  assert.equal(r.status, 200);
  const body = await r.json();
  assert.equal(body.team, true);
  const byId = new Map<number, Record<string, unknown>>(body.tracks.map((t: Record<string, unknown>) => [t.id as number, t]));
  assert.equal(byId.get(ids[0])!.shortlistedBy, await nameOf(other));
  assert.equal(byId.get(ids[0])!.comments, 2);
  assert.equal(byId.get(ids[1])!.shortlistedBy, null);
  assert.equal(byId.get(ids[1])!.comments, 0);
  // Only the new keys are added to each track: no id, email or comment text for the marks.
  const keys = Object.keys(byId.get(ids[0])!);
  assert.ok(keys.includes("shortlistedBy") && keys.includes("comments"));
  assert.ok(!keys.some((k) => /email|shortlistedById|author|body/i.test(k)), keys.join(","));
  assert.ok(!JSON.stringify(body).includes("@example.test"));
  assert.ok(!JSON.stringify(body).includes("Strong drop"));
});

test("a teammate who left shows as Former teammate", async () => {
  const { q } = await import("../src/lib/db");
  const { toggleShortlist } = await import("../src/lib/team");
  await teamsOn();
  const owner = await account("team");
  const member = await account();
  const leaver = await account();
  await join(owner, member);
  await join(owner, leaver);
  const { c, ids } = await collection(owner, "Kept");
  await toggleShortlist(leaver, { id: ids[0] });
  await q.run("DELETE FROM account_members WHERE account_id = ? AND user_id = ?", owner, leaver);
  const body = await (await open(await signedIn(member), c, owner)).json();
  assert.equal(body.tracks[0].shortlistedBy, "Former teammate");
});

test("two desks: B can't open A's collection, on its own desk (404) or with A's header (409)", async () => {
  const { toggleShortlist, addComment } = await import("../src/lib/team");
  await teamsOn();
  const a = await account("team");
  const aMate = await account();
  await join(a, aMate);
  const { c: aColl, ids } = await collection(a, "A track");
  await toggleShortlist(aMate, { id: ids[0] });
  await addComment(aMate, { id: ids[0] }, "Private to A");
  const b = await account("team");
  const bMate = await account();
  await join(b, bMate);
  const bTok = await signedIn(b);
  assert.equal((await open(bTok, aColl)).status, 404);
  assert.equal((await open(bTok, aColl, a)).status, 409);
});
