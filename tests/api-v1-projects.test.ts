import { test } from "node:test";
import assert from "node:assert/strict";
import { testDataDir } from "./test-db";
import { inRequest } from "./request-scope";

// Projects in the app, read only (Safety design clear, 29 Nov): the desk's own projects and tracks, named fields only,
// covers and audio through the app's own routes, nothing from another desk, no writes.
process.env.DATA_DIR = testDataDir("ft-api-v1-projects-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.S3_BUCKET;
delete process.env.SCAN_URL;
delete process.env.RESEND_API_KEY;
delete process.env.VERCEL_ENV;
delete process.env.ADMIN_EMAILS;

let n = 0;
async function user() {
  const { q, now } = await import("../src/lib/db");
  n++;
  const t = now();
  return Number((await q.get<{ id: number }>(
    "INSERT INTO users (email, password_hash, name, handle, plan, kind, tz, created_at, email_verified_at) VALUES (?, 'h', ?, ?, 'pro', 'dj', 'UTC', ?, ?) RETURNING id",
    `proj${n}@example.test`, `Proj ${n}`, `projdesk${n}`, t, t,
  ))!.id);
}

async function project(desk: number, name: string, artKey: string | null = null) {
  const { q, now } = await import("../src/lib/db");
  return Number((await q.get<{ id: number }>("INSERT INTO library_folders (user_id, name, created_at, art_key) VALUES (?, ?, ?, ?) RETURNING id", desk, name, now(), artKey))!.id);
}

async function track(desk: number, folder: number | null, title: string, ageMs = 0) {
  const { q, now } = await import("../src/lib/db");
  const key = `audio/${desk}/${title.replace(/\W/g, "")}-${Math.random().toString(36).slice(2)}.wav`;
  const id = Number((await q.get<{ id: number }>(
    "INSERT INTO library_tracks (user_id, title, artist, genre, file_key, original_name, mime, size, duration, peaks, folder_id, created_at) VALUES (?, ?, 'Artist', 'House', ?, 'secret-name.wav', 'audio/wav', 4, 200, '[1,2,3]', ?, ?) RETURNING id",
    desk, title, key, folder, now() - ageMs,
  ))!.id);
  return { id, key };
}

async function put(key: string, bytes: Uint8Array, type: string) {
  const { storage } = await import("../src/lib/storage");
  await (await storage()).put(key, bytes, type);
}

const req = (token: string | null, route: string, method = "GET") =>
  new Request(`http://localhost${route}`, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), "content-type": "application/json" }, body: method === "GET" ? undefined : "{}" });
const run = async (fn: () => Promise<Response>) => (await inRequest(new Map(), "203.0.113.71", fn)).answer as Response;

async function signedIn(id: number, tick = true) {
  const { issueAppSession } = await import("../src/lib/app-auth");
  const terms = await import("../src/app/api/v1/terms/route");
  const { accessToken } = await issueAppSession(id, "test");
  if (tick) {
    const state = await (await run(async () => terms.GET(req(accessToken, "/api/v1/terms")))).json();
    await run(async () => terms.POST(new Request("http://localhost/api/v1/terms", { method: "POST", headers: { authorization: `Bearer ${accessToken}`, "content-type": "application/json" }, body: JSON.stringify({ tick: true, hash: state.hash }) })));
  }
  return accessToken;
}

const routes = async () => ({
  list: await import("../src/app/api/v1/projects/route"),
  tracks: await import("../src/app/api/v1/projects/[id]/tracks/route"),
  art: await import("../src/app/api/v1/projects/[id]/art/route"),
  audio: await import("../src/app/api/v1/projects/tracks/[trackId]/audio/route"),
});
const params = <T extends object>(p: T) => ({ params: Promise.resolve(p) }) as never;

const getList = async (token: string | null) => run(async () => (await routes()).list.GET(req(token, "/api/v1/projects")));
const getTracks = async (token: string | null, id: string) => run(async () => (await routes()).tracks.GET(req(token, `/api/v1/projects/${id}/tracks`), params({ id })));
const getArt = async (token: string | null, id: string) => run(async () => (await routes()).art.GET(req(token, `/api/v1/projects/${id}/art`), params({ id })));
const getAudio = async (token: string | null, trackId: string) =>
  run(async () => (await routes()).audio.GET(req(token, `/api/v1/projects/tracks/${trackId}/audio`), params({ trackId })));

test("the list: own projects with counts, length and cover links, loose tracks, allowance; nothing of B's, no keys", async () => {
  const a = await user();
  const b = await user();
  const withCover = await project(a, "Summer EP", `folder-art/${a}/cover.webp`);
  const odd = await project(a, "Odd cover", `audio/${a}/not-an-image.wav`);
  await track(a, withCover, "One");
  await track(a, withCover, "Two");
  await track(a, null, "Loose");
  const theirs = await project(b, "B secret project", `folder-art/${b}/b.webp`);
  await track(b, theirs, "B track");
  await track(b, null, "B loose");

  const res = await getList(await signedIn(a));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "no-store");
  const raw = await res.text();
  assert.ok(!raw.includes("folder-art/") && !raw.includes("audio/") && !raw.includes("B secret"), "no storage keys, nothing of B's");
  const body = JSON.parse(raw);
  assert.deepEqual(Object.keys(body).sort(), ["canCreate", "folders", "limit", "loose", "maxProjects", "projects", "used"]);
  assert.equal(body.loose, 1);
  assert.equal(body.used, 3);
  assert.ok(body.limit > 0);
  assert.deepEqual(body.projects.map((p: { id: number }) => p.id), [withCover, odd]);
  for (const p of body.projects) assert.deepEqual(Object.keys(p).sort(), ["art", "createdAt", "duration", "folderId", "id", "name", "tracks"]);
  const [ep, oddOne] = body.projects;
  assert.equal(ep.tracks, 2);
  assert.equal(ep.duration, 400);
  assert.match(ep.art, new RegExp(`^/api/v1/projects/${withCover}/art\\?v=[0-9a-f]{12}$`));
  assert.equal(oddOne.art, null, "a key the art route won't serve gets no link");
});

test("tracks: a project's own tracks newest first, named fields only; none means loose; B's project or a bad id is Not found", async () => {
  const a = await user();
  const b = await user();
  const p = await project(a, "Set");
  const older = await track(a, p, "Older", 60_000);
  const newer = await track(a, p, "Newer");
  const loose = await track(a, null, "Loose one");
  const theirs = await project(b, "Theirs");
  await track(b, theirs, "Hidden");
  const token = await signedIn(a);

  const res = await getTracks(token, String(p));
  assert.equal(res.status, 200);
  const raw = await res.text();
  assert.ok(!raw.includes("audio/") && !raw.includes("secret-name") && !raw.includes("peaks") && !raw.includes("audio/wav"), "no keys, file names, types or waveforms");
  const body = JSON.parse(raw);
  assert.deepEqual(Object.keys(body), ["tracks"]);
  assert.deepEqual(body.tracks.map((t: { id: number }) => t.id), [newer.id, older.id]);
  for (const t of body.tracks) assert.deepEqual(Object.keys(t).sort(), ["artist", "createdAt", "duration", "genre", "id", "title"]);

  const none = await (await getTracks(token, "none")).json();
  assert.deepEqual(none.tracks.map((t: { id: number }) => t.id), [loose.id]);

  const answers = new Set<string>();
  for (const id of [String(theirs), "999999", "01", "1e3", "-1", "abc"]) {
    const r = await getTracks(token, id);
    assert.equal(r.status, 404, id);
    answers.add(await r.text());
  }
  assert.equal(answers.size, 1, "one answer for not theirs, missing or malformed");
});

test("cover art: own cover streams as an image with nosniff and sandbox; B's, none, held or not an image is one Not found", async () => {
  const { q, now } = await import("../src/lib/db");
  const a = await user();
  const b = await user();
  const key = `folder-art/${a}/c-${Date.now()}.webp`;
  await put(key, new Uint8Array([82, 73, 70, 70]), "image/webp");
  const mine = await project(a, "Mine", key);
  const bKey = `folder-art/${b}/c-${Date.now()}.webp`;
  await put(bKey, new Uint8Array([82, 73, 70, 70]), "image/webp");
  const theirs = await project(b, "Theirs", bKey);
  const bare = await project(a, "No cover");
  const wavKey = `audio/${a}/x.wav`;
  await put(wavKey, new Uint8Array([1, 2]), "audio/wav");
  const wav = await project(a, "Wav cover", wavKey);
  const token = await signedIn(a);

  const ok = await getArt(token, String(mine));
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get("content-type"), "image/webp");
  assert.equal(ok.headers.get("x-content-type-options"), "nosniff");
  assert.match(ok.headers.get("content-security-policy") ?? "", /sandbox/);
  assert.match(ok.headers.get("cache-control") ?? "", /^private/);
  await ok.arrayBuffer();

  const answers = new Set<string>();
  for (const id of [theirs, bare, wav, 999999]) {
    const r = await getArt(token, String(id));
    assert.equal(r.status, 404, String(id));
    answers.add(await r.text());
  }
  await q.run("INSERT INTO file_digests (file_key, sha256, size, checked_at, status) VALUES (?, '', 0, ?, 'mismatch')", key, now());
  const held = await getArt(token, String(mine));
  assert.equal(held.status, 404, "held by the fingerprint check");
  answers.add(await held.text());
  assert.equal(answers.size, 1);
});

test("audio: own track streams with its stored type and nosniff; B's track, a bad id or a held file is Not found", async () => {
  const { q, now } = await import("../src/lib/db");
  const a = await user();
  const b = await user();
  const mine = await track(a, null, "Play me");
  await put(mine.key, new Uint8Array([1, 2, 3, 4]), "audio/wav");
  const theirs = await track(b, null, "Not yours");
  await put(theirs.key, new Uint8Array([1, 2, 3, 4]), "audio/wav");
  const token = await signedIn(a);

  const ok = await getAudio(token, String(mine.id));
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get("content-type"), "audio/wav");
  assert.equal(ok.headers.get("x-content-type-options"), "nosniff");
  assert.match(ok.headers.get("cache-control") ?? "", /no-store/);
  await ok.arrayBuffer();

  for (const id of [String(theirs.id), "0", "01", "abc"]) assert.equal((await getAudio(token, id)).status, 404, id);
  await q.run("INSERT INTO file_digests (file_key, sha256, size, checked_at, status) VALUES (?, '', 0, ?, 'missing')", mine.key, now());
  assert.equal((await getAudio(token, String(mine.id))).status, 404, "held");
});

test("signed out 401, Terms not ticked 403 on every route; no write methods", async () => {
  const a = await user();
  const p = await project(a, "P");
  const t = await track(a, p, "T");
  const unticked = await signedIn(a, false);
  for (const token of [null, unticked]) {
    const want = token ? 403 : 401;
    assert.equal((await getList(token)).status, want);
    assert.equal((await getTracks(token, String(p))).status, want);
    assert.equal((await getArt(token, String(p))).status, want);
    assert.equal((await getAudio(token, String(t.id))).status, want);
  }
  const r = await routes();
  // The list takes POST to make a project (board #369, tested in api-v1-project-create) and the cover takes POST and
  // DELETE (board #385, tested in api-v1-cover-upload); everything else stays read-only.
  for (const mod of [r.tracks, r.audio]) assert.deepEqual(Object.keys(mod).filter((k) => /^(POST|PUT|PATCH|DELETE)$/.test(k)), []);
  assert.deepEqual(Object.keys(r.art).filter((k) => /^(POST|PUT|PATCH|DELETE)$/.test(k)).sort(), ["DELETE", "POST"]);
  assert.deepEqual(Object.keys(r.list).filter((k) => /^(POST|PUT|PATCH|DELETE)$/.test(k)), ["POST"]);
});

test("each route has its own hourly cap", async () => {
  const { q, now } = await import("../src/lib/db");
  const a = await user();
  const p = await project(a, "Capped");
  const t = await track(a, p, "Capped track");
  const token = await signedIn(a);
  const fill = async (bucket: string, count: number) => {
    for (let i = 0; i < count; i++) await q.run("INSERT INTO rate_events (bucket, key, created_at) VALUES (?, ?, ?)", bucket, String(a), now());
  };
  await fill("app_projects", 600);
  assert.equal((await getList(token)).status, 429);
  assert.equal((await getTracks(token, String(p))).status, 200, "the list's cap is its own");
  await fill("app_project_tracks", 600);
  assert.equal((await getTracks(token, String(p))).status, 429);
  await fill("app_project_art", 1200);
  assert.equal((await getArt(token, String(p))).status, 429);
  await fill("app_project_audio", 600);
  assert.equal((await getAudio(token, String(t.id))).status, 429);
});
