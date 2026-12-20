import { test } from "node:test";
import assert from "node:assert/strict";
import { testDataDir } from "./test-db";
import { inRequest } from "./request-scope";
import { waveformValues } from "../src/lib/waveform-values";

// The waveform the app gets with a track's play link (board #647): the same access check as the sound, so whoever may
// not play a track gets no link and no waveform, and storage is never asked for a link.
process.env.DATA_DIR = testDataDir("ft-api-v1-waveform-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.S3_BUCKET;
delete process.env.SCAN_URL;
delete process.env.RESEND_API_KEY;
delete process.env.VERCEL_ENV;
delete process.env.ADMIN_EMAILS;

const STORED = "[0,0.25,1]";
const VALUES = [0, 0.25, 1];

let serial = 0;
async function account(plan = "team") {
  const { q, now } = await import("../src/lib/db");
  const t = now();
  const n = ++serial;
  return Number((await q.get<{ id: number }>(
    "INSERT INTO users (email, password_hash, name, handle, plan, kind, tz, created_at, email_verified_at) VALUES (?, 'h', ?, ?, ?, 'dj', 'UTC', ?, ?) RETURNING id",
    `wave${n}@example.test`, `Wave ${n}`, `wavedesk${n}`, plan, t, t,
  ))!.id);
}

type Made = { id: number; key: string };

async function deskTrack(desk: number, peaks: string | null): Promise<Made> {
  const { q, now } = await import("../src/lib/db");
  const n = ++serial;
  const key = `audio/${desk}/desk-${n}.wav`;
  const sender = (await q.get<{ id: number }>("INSERT INTO senders (user_id, email, name, created_at) VALUES (?, ?, 'S', ?) RETURNING id", desk, `s${n}@send.test`, now()))!.id;
  const id = Number((await q.get<{ id: number }>(
    "INSERT INTO tracks (user_id, sender_id, token, title, artist, original_name, mime, size, created_at, file_key, peaks) VALUES (?, ?, ?, 'T', 'A', 't.wav', 'audio/wav', 1, ?, ?, ?) RETURNING id",
    desk, sender, `wave-${n}`, now(), key, peaks,
  ))!.id);
  return { id, key };
}

async function projectTrack(desk: number, peaks: string | null): Promise<Made> {
  const { q, now } = await import("../src/lib/db");
  const key = `audio/${desk}/project-${++serial}.wav`;
  const id = Number((await q.get<{ id: number }>(
    "INSERT INTO library_tracks (user_id, title, artist, genre, file_key, original_name, mime, size, duration, peaks, created_at) VALUES (?, 'T', 'A', 'House', ?, 't.wav', 'audio/wav', 4, 200, ?, ?) RETURNING id",
    desk, key, peaks, now(),
  ))!.id);
  return { id, key };
}

const request = (token: string | null, route: string, { desk, body }: { desk?: number; body?: unknown } = {}) =>
  new Request(`http://localhost${route}`, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(desk === undefined ? {} : { "x-floortest-desk": String(desk) }),
      "content-type": "application/json",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const run = async (fn: () => Promise<Response>) => (await inRequest(new Map(), "203.0.113.64", fn, { dropAfter: true })).answer as Response;

async function signedIn(id: number, tick = true) {
  const { issueAppSession } = await import("../src/lib/app-auth");
  const terms = await import("../src/app/api/v1/terms/route");
  const { accessToken } = await issueAppSession(id, "test");
  if (!tick) return accessToken;
  const state = await (await run(async () => terms.GET(request(accessToken, "/api/v1/terms")))).json();
  await run(async () => terms.POST(request(accessToken, "/api/v1/terms", { body: { tick: true, hash: state.hash } })));
  return accessToken;
}

const ROUTES = [
  {
    name: "desk track",
    make: deskTrack,
    remove: async (_desk: number, id: number) => {
      const { q, now } = await import("../src/lib/db");
      await q.run("UPDATE tracks SET deleted_at = ? WHERE id = ?", now(), id);
      assert.equal((await q.get<{ peaks: string }>("SELECT peaks FROM tracks WHERE id = ?", id))?.peaks, STORED, "the values are still in the row");
    },
    play: async (token: string | null, id: number, desk?: number) => {
      const { GET } = await import("../src/app/api/v1/tracks/[id]/audio/route");
      return run(async () => GET(request(token, `/api/v1/tracks/${id}/audio`, { desk }), { params: Promise.resolve({ id: String(id) }) } as never));
    },
  },
  {
    name: "Projects track",
    make: projectTrack,
    remove: async (desk: number, id: number) => {
      const { deleteLibraryTrack } = await import("../src/lib/library");
      assert.equal(await deleteLibraryTrack({ id: desk, actor_id: desk }, id), true);
    },
    play: async (token: string | null, id: number, desk?: number) => {
      const { GET } = await import("../src/app/api/v1/projects/tracks/[trackId]/audio/route");
      return run(async () => GET(request(token, `/api/v1/projects/tracks/${id}/audio`, { desk }), { params: Promise.resolve({ trackId: String(id) }) } as never));
    },
  },
];

/** Local storage has no links, so it hands out pretend ones while `fn` runs; `asked` holds every key it was asked for. */
async function withLinks(fn: (asked: string[]) => Promise<void>) {
  const { storage } = await import("../src/lib/storage");
  const store = await storage();
  const real = store.signedGetUrl;
  const asked: string[] = [];
  store.signedGetUrl = async (key) => {
    asked.push(key);
    return `https://files.example.test/${key}`;
  };
  try {
    await fn(asked);
  } finally {
    store.signedGetUrl = real;
  }
}

async function plays(r: Response, track: Made, peaks: number[] | null, why: string) {
  assert.equal(r.status, 200, why);
  assert.match(r.headers.get("cache-control") ?? "", /no-store/, why);
  assert.deepEqual(await r.json(), { url: `https://files.example.test/${track.key}`, expiresIn: 300, peaks }, why);
}

/** Refused: the status, no link, no waveform, and storage never asked. */
async function refused(asked: string[], ask: () => Promise<Response>, status: number, why: string) {
  const before = asked.length;
  const r = await ask();
  assert.equal(r.status, status, why);
  const answer = (await r.json()) as Record<string, unknown>;
  assert.ok(!("url" in answer) && !("peaks" in answer), why);
  assert.equal(asked.length, before, `${why}: storage isn't asked for a link`);
  return answer;
}

for (const route of ROUTES) {
  test(`${route.name}: its own desk gets the link and waveform; another desk gets the same answer as for a missing track`, () =>
    withLinks(async (asked) => {
      const owner = await account();
      const other = await account();
      const track = await route.make(owner, STORED);
      const bare = await route.make(owner, null);
      const mine = await signedIn(owner);
      const theirs = await signedIn(other);
      await plays(await route.play(mine, track.id), track, VALUES, "the owner");
      await plays(await route.play(mine, bare.id), bare, null, "no waveform yet: null, and it still plays");
      assert.deepEqual(await refused(asked, () => route.play(theirs, track.id), 404, "another desk's real track"), { error: "Not found" });
      assert.deepEqual(await refused(asked, () => route.play(theirs, 987654321), 404, "a missing track"), { error: "Not found" });
    }));

  test(`${route.name}: damaged values are left out and the track still plays`, () =>
    withLinks(async () => {
      const owner = await account();
      const token = await signedIn(owner);
      const broken = await route.make(owner, "[0.1,");
      await plays(await route.play(token, broken.id), broken, null, "broken text");
      const wild = await route.make(owner, "[-3,0.126,9]");
      await plays(await route.play(token, wild.id), wild, [0, 0.13, 1], "held between 0 and 1");
    }));

  test(`${route.name}: nothing once it's deleted`, () =>
    withLinks(async (asked) => {
      const owner = await account();
      const token = await signedIn(owner);
      const track = await route.make(owner, STORED);
      await plays(await route.play(token, track.id), track, VALUES, "before");
      await route.remove(owner, track.id);
      await refused(asked, () => route.play(token, track.id), 404, "deleted");
    }));

  test(`${route.name}: nothing while its file is held, and back once it's ok`, () =>
    withLinks(async (asked) => {
      const { q, now } = await import("../src/lib/db");
      const owner = await account();
      const token = await signedIn(owner);
      const track = await route.make(owner, STORED);
      await q.run("INSERT INTO file_digests (file_key, sha256, size, checked_at, status) VALUES (?, '', 0, ?, 'ok')", track.key, now());
      for (const status of ["mismatch", "missing"]) {
        await q.run("UPDATE file_digests SET status = ? WHERE file_key = ?", status, track.key);
        await refused(asked, () => route.play(token, track.id), 404, status);
      }
      await q.run("UPDATE file_digests SET status = 'ok' WHERE file_key = ?", track.key);
      await plays(await route.play(token, track.id), track, VALUES, "ok again");
    }));

  test(`${route.name}: signed out 401, Terms not ticked 403`, () =>
    withLinks(async (asked) => {
      const owner = await account();
      const track = await route.make(owner, STORED);
      const unticked = await signedIn(owner, false);
      await refused(asked, () => route.play(null, track.id), 401, "signed out");
      await refused(asked, () => route.play(unticked, track.id), 403, "Terms not ticked");
    }));

  test(`${route.name}: a team member gets them on the team's desk, and nothing after leaving the team`, () =>
    withLinks(async (asked) => {
      const { q, now } = await import("../src/lib/db");
      await q.run("INSERT INTO switches (key, on_, updated_at) VALUES ('teams', 1, ?) ON CONFLICT (key) DO UPDATE SET on_ = 1", now());
      const team = await account("team");
      const member = await account("pro");
      const track = await route.make(team, STORED);
      await q.run("INSERT INTO account_members (account_id, user_id, role, created_at) VALUES (?, ?, 'member', ?)", team, member, now());
      const token = await signedIn(member);
      await plays(await route.play(token, track.id, team), track, VALUES, "a Member on the team's desk");
      await refused(asked, () => route.play(token, track.id), 404, "the same person on their own desk");
      await q.run("DELETE FROM account_members WHERE account_id = ? AND user_id = ?", team, member);
      await refused(asked, () => route.play(token, track.id, team), 409, "removed from the team");
    }));
}

test("Projects track: the hourly limit answers before the track is looked up", () =>
  withLinks(async (asked) => {
    const { q, now } = await import("../src/lib/db");
    const owner = await account();
    const track = await projectTrack(owner, STORED);
    const token = await signedIn(owner);
    for (let i = 0; i < 600; i++) await q.run("INSERT INTO rate_events (bucket, key, created_at) VALUES ('app_project_audio', ?, ?)", String(owner), now());
    await refused(asked, () => ROUTES[1].play(token, track.id), 429, "a real track");
    await refused(asked, () => ROUTES[1].play(token, 987654321), 429, "a missing track gets the same answer");
  }));

test("waveformValues: 1 to 400 finite numbers held between 0 and 1, or null; it never throws", () => {
  assert.deepEqual(waveformValues("[0.5]"), [0.5]);
  assert.equal(waveformValues(JSON.stringify(Array(400).fill(0.5)))?.length, 400);
  assert.deepEqual(waveformValues("[-1,2,0.333]"), [0, 1, 0.33]);
  for (const bad of [null, undefined, "", "null", "{}", "5", '"0.5"', "[]", "[0.5", "[null]", '["0.5"]', "[0.5,null]", "[[0.5]]", "[1e999]", "[NaN]", JSON.stringify(Array(401).fill(0.5))])
    assert.equal(waveformValues(bad), null, String(bad).slice(0, 20));
  assert.equal(waveformValues(`[0.5${" ".repeat(16 * 1024)}]`), null, "over the length limit, though it would parse");
});
