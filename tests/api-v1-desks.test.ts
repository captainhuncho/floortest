import { test } from "node:test";
import assert from "node:assert/strict";
import { testDataDir } from "./test-db";
import { inRequest } from "./request-scope";

// The app's desk switcher list (GET /api/v1/desks): the person's own desk, then the team desks the website's switcher
// lists, each checked with the same rule appDesk uses, so every listed desk opens and every dropped one is refused.
process.env.DATA_DIR = testDataDir("ft-api-v1-desks-");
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
    `desks${n}@example.test`, `Desks ${n}`, `desksacct${n}`, plan, t, t,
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


const desks = async (token: string, desk?: number) =>
  run(async () => (await import("../src/app/api/v1/desks/route")).GET(req(token, "/api/v1/desks", { desk })));
const list = async (token: string, desk?: number) => (await (await desks(token, desk)).json()).desks as { id: number; name: string; role: string }[];
// A desk route the app calls with the header: 200 when appDesk opens the desk, 409 deskGone when it refuses it.
const opens = async (token: string, desk: number) =>
  (await run(async () => (await import("../src/app/api/v1/queue/route")).GET(req(token, "/api/v1/queue", { desk })))).status;

async function rename(id: number, name: string) {
  const { q } = await import("../src/lib/db");
  await q.run("UPDATE users SET name = ? WHERE id = ?", name, id);
}

test("own desk only: the person's own desk, as owner, and nothing else", async () => {
  const me = await account();
  const tok = await signedIn(me);
  const r = await desks(tok);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("cache-control"), "no-store");
  const body = await r.json();
  assert.deepEqual(Object.keys(body), ["desks"]);
  const { q } = await import("../src/lib/db");
  const name = (await q.get<{ name: string }>("SELECT name FROM users WHERE id = ?", me))?.name;
  assert.deepEqual(body.desks, [{ id: me, name, role: "owner" }]);
  assert.deepEqual(Object.keys(body.desks[0]).sort(), ["id", "name", "role"]);
});

test("own desk first, then team desks by name, then id; names can repeat", async () => {
  await teamsOn();
  const me = await account();
  const [a, b, c] = [await account(), await account(), await account()];
  await rename(a, "Zed Records");
  await rename(b, "Alpha");
  await rename(c, "Alpha");
  for (const t of [a, b, c]) await join(t, me);
  const tok = await signedIn(me);
  const got = await list(tok);
  assert.equal(got[0].id, me);
  assert.equal(got[0].role, "owner");
  assert.deepEqual(got.slice(1).map((d) => d.id), [Math.min(b, c), Math.max(b, c), a]);
  assert.deepEqual(got.slice(1).map((d) => d.role), ["member", "member", "member"]);
  // No email, handle, plan or seats anywhere in the answer.
  assert.ok(!/@|desksacct|"plan"|seats/.test(JSON.stringify(got)));
});

test("role is the one that counts now: an admin without two-step is a member, with it an admin", async () => {
  const { q } = await import("../src/lib/db");
  await teamsOn();
  const team = await account("team");
  const me = await account();
  await join(team, me, "admin");
  const tok = await signedIn(me);
  assert.equal((await list(tok)).find((d) => d.id === team)?.role, "member");
  await q.run("UPDATE users SET totp_enabled_at = ? WHERE id = ?", Date.now(), me);
  assert.equal((await list(tok)).find((d) => d.id === team)?.role, "admin");
});

test("every listed desk opens on a desk route; a desk dropped from the list is refused there too", async () => {
  const { q, now } = await import("../src/lib/db");
  await teamsOn();
  const me = await account();
  const kept = await account();
  const suspended = await account();
  const removed = await account();
  const full = await account("pro"); // Pro: the owner and one member.
  const earlier = await account();
  for (const t of [kept, suspended, removed]) await join(t, me);
  await join(full, earlier, "member", now() - 60_000);
  await join(full, me);
  const tok = await signedIn(me);
  const listed = (await list(tok)).map((d) => d.id);
  assert.ok(!listed.includes(full), "a paused seat is not listed");
  assert.equal(await opens(tok, full), 409);
  for (const id of listed.slice(1)) assert.equal(await opens(tok, id), 200, `listed desk ${id} opens`);
  await q.run("UPDATE users SET suspended_at = ? WHERE id = ?", now(), suspended);
  await q.run("DELETE FROM account_members WHERE account_id = ? AND user_id = ?", removed, me);
  const after = (await list(tok)).map((d) => d.id);
  assert.deepEqual(after, [me, kept]);
  assert.equal(await opens(tok, suspended), 409);
  assert.equal(await opens(tok, removed), 409);
  assert.equal(await opens(tok, kept), 200);
});

test("a person route: the desk header is ignored, even naming a team they're not on", async () => {
  await teamsOn();
  const me = await account();
  const mine = await account();
  const stranger = await account();
  await join(mine, me);
  const tok = await signedIn(me);
  const plain = await list(tok);
  assert.deepEqual(await list(tok, mine), plain);
  const r = await desks(tok, stranger);
  assert.equal(r.status, 200);
  assert.deepEqual((await r.json()).desks, plain);
});

test("two people: B's list never shows A's teams", async () => {
  await teamsOn();
  const a = await account();
  const b = await account();
  const aTeam = await account();
  await join(aTeam, a);
  const bList = (await list(await signedIn(b))).map((d) => d.id);
  assert.deepEqual(bList, [b]);
  assert.ok((await list(await signedIn(a))).some((d) => d.id === aTeam));
});

test("120 an hour per person, then 429; signed out 401", async () => {
  const { q, now } = await import("../src/lib/db");
  const me = await account();
  const tok = await signedIn(me);
  for (let i = 0; i < 119; i++) await q.run("INSERT INTO rate_events (bucket, key, created_at) VALUES ('app_desks', ?, ?)", String(me), now());
  assert.equal((await desks(tok)).status, 200, "the 120th call in the hour is allowed");
  assert.equal((await desks(tok)).status, 429);
  assert.equal((await run(async () => (await import("../src/app/api/v1/desks/route")).GET(req(null, "/api/v1/desks")))).status, 401);
});

test("with teams switched off, only the own desk is listed and team desks are refused", async () => {
  const { q, now } = await import("../src/lib/db");
  await teamsOn();
  const me = await account();
  const team = await account();
  await join(team, me);
  const tok = await signedIn(me);
  assert.equal((await list(tok)).length, 2);
  await q.run("UPDATE switches SET on_ = 0, updated_at = ? WHERE key = 'teams'", now());
  try {
    assert.deepEqual((await list(tok)).map((d) => d.id), [me]);
    assert.equal(await opens(tok, team), 409);
  } finally {
    await teamsOn();
  }
});
