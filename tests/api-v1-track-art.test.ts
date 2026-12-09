import { test } from "node:test";
import assert from "node:assert/strict";
import { testDataDir } from "./test-db";
import { inRequest } from "./request-scope";

// Track artwork in the app (Safety design clear, 29 Nov): own desk only, one answer for anything else, only the three
// image types, and no storage key on the phone.
process.env.DATA_DIR = testDataDir("ft-api-v1-track-art-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.S3_BUCKET;
delete process.env.SCAN_URL;
delete process.env.RESEND_API_KEY;
delete process.env.VERCEL_ENV;
delete process.env.ADMIN_EMAILS;

// A 1x1 PNG.
const PNG = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64"));

async function user(n: number) {
  const { q, now } = await import("../src/lib/db");
  const t = now();
  return Number((await q.get<{ id: number }>(
    "INSERT INTO users (email, password_hash, name, handle, plan, kind, tz, created_at, email_verified_at) VALUES (?, 'h', ?, ?, 'pro', 'dj', 'UTC', ?, ?) RETURNING id",
    `art${n}@example.test`, `Art ${n}`, `artdesk${n}`, t, t,
  ))!.id);
}

async function track(desk: number, artKey: string | null) {
  const { q, now } = await import("../src/lib/db");
  const t = now();
  const sender = (await q.get<{ id: number }>("INSERT INTO senders (user_id, email, name, created_at) VALUES (?, ?, 'S', ?) RETURNING id", desk, `s${desk}-${Math.random()}@send.io`, t))!.id;
  return (await q.get<{ id: number }>(
    "INSERT INTO tracks (user_id, sender_id, token, title, artist, original_name, mime, size, created_at, file_key, art_key) VALUES (?, ?, ?, 'T', 'A', 't.wav', 'audio/wav', 1, ?, ?, ?) RETURNING id",
    desk, sender, `tok-${desk}-${Math.random()}`, t, `audio/${desk}-${Math.random()}.wav`, artKey,
  ))!.id;
}

const req = (token: string | null, route: string, body?: unknown) =>
  new Request(`http://localhost${route}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const run = async (fn: () => Promise<Response>) => (await inRequest(new Map(), "203.0.113.61", fn)).answer as Response;

async function signedIn(id: number, tick = true) {
  const { issueAppSession } = await import("../src/lib/app-auth");
  const terms = await import("../src/app/api/v1/terms/route");
  const { accessToken } = await issueAppSession(id, "test");
  if (tick) {
    const state = await (await run(async () => terms.GET(req(accessToken, "/api/v1/terms")))).json();
    await run(async () => terms.POST(req(accessToken, "/api/v1/terms", { tick: true, hash: state.hash })));
  }
  return accessToken;
}

const art = async () => import("../src/app/api/v1/tracks/[id]/art/route");
const getArt = async (token: string | null, id: string, query = "") =>
  run(async () => (await art()).GET(req(token, `/api/v1/tracks/${id}/art${query}`), { params: Promise.resolve({ id }) } as never));

async function putArt(key: string) {
  const { storage } = await import("../src/lib/storage");
  await (await storage()).put(key, PNG, "image/png");
}

test("own artwork is served as its image type with safe headers; thumb is a private WebP", async () => {
  const a = await user(1);
  const token = await signedIn(a);
  const key = `art/${a}-own.png`;
  await putArt(key);
  const id = await track(a, key);

  const res = await getArt(token, String(id));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "image/png");
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  assert.equal(res.headers.get("content-disposition"), "inline");
  assert.equal(res.headers.get("content-security-policy"), "sandbox; default-src 'none'");
  assert.match(res.headers.get("cache-control") ?? "", /^private, max-age=\d+$/);
  assert.doesNotMatch(res.headers.get("cache-control") ?? "", /immutable/);

  const thumb = await getArt(token, String(id), "?size=thumb");
  assert.equal(thumb.status, 200);
  assert.equal(thumb.headers.get("content-type"), "image/webp");
  assert.match(thumb.headers.get("cache-control") ?? "", /^private/);
  // Board #425 (owner 8 Dec, option 1): Queue cards ask for ?size=large, a direct 200 like the cover routes (the app
  // refuses redirects), and ?size=original for a full-screen picture.
  for (const size of ["large", "original"]) {
    const r = await getArt(token, String(id), `?size=${size}`);
    assert.equal(r.status, 200, size);
    assert.equal(r.headers.get("location"), null, `${size}: no redirect`);
    assert.match(r.headers.get("cache-control") ?? "", /^private/, size);
  }
  assert.equal((await getArt(token, String(id), "?size=large")).headers.get("content-type"), "image/webp");
});

test("another desk's artwork, a missing track, no artwork and bad ids all get the same 404", async () => {
  const a = await user(2);
  const b = await user(3);
  const ta = await signedIn(a);
  const keyB = `art/${b}-b.png`;
  await putArt(keyB);
  const theirs = await track(b, keyB);
  const none = await track(a, null);
  const answers: string[] = [];
  for (const id of [String(theirs), "999999", String(none), "1e3", "-1", "01", "abc", `${theirs}.0`]) {
    const res = await getArt(ta, id);
    assert.equal(res.status, 404, `id ${id}`);
    answers.push(await res.text());
  }
  assert.equal(new Set(answers).size, 1, "one answer for all of them");
});

test("held artwork (failed fingerprint) and a key outside the three image types get 404", async () => {
  const { q, now } = await import("../src/lib/db");
  const a = await user(4);
  const token = await signedIn(a);
  const held = `art/${a}-held.png`;
  await putArt(held);
  await q.run("INSERT INTO file_digests (file_key, sha256, size, checked_at, status) VALUES (?, '', 0, ?, 'mismatch')", held, now());
  assert.equal((await getArt(token, String(await track(a, held)))).status, 404);

  const svg = `art/${a}-x.svg`;
  await putArt(svg);
  assert.equal((await getArt(token, String(await track(a, svg)))).status, 404, "never served as a guessed type");
});

test("signed out gets 401 and Terms not ticked gets 403", async () => {
  const a = await user(5);
  const key = `art/${a}-t.png`;
  await putArt(key);
  const id = String(await track(a, key));
  assert.equal((await getArt(null, id)).status, 401);
  assert.equal((await getArt(await signedIn(a, false), id)).status, 403);
});

test("queue rows carry art only when there is artwork, and never the storage key", async () => {
  const queue = await import("../src/app/api/v1/queue/route");
  const a = await user(6);
  const token = await signedIn(a);
  const key = `art/${a}-secret-key.png`;
  const withArt = await track(a, key);
  const without = await track(a, null);
  const res = await run(async () => queue.GET(req(token, "/api/v1/queue")));
  assert.equal(res.status, 200);
  const raw = await res.text();
  assert.ok(!raw.includes(key) && !raw.includes("art_key") && !raw.includes("secret-key"), "no key on the phone");
  const rows = JSON.parse(raw).tracks as { id: number; art: string | null }[];
  assert.match(rows.find((r) => r.id === withArt)!.art!, new RegExp(`^/api/v1/tracks/${withArt}/art\\?v=[0-9a-f]{12}$`));
  assert.equal(rows.find((r) => r.id === without)!.art, null);
  const keys = Object.keys(rows[0]).sort();
  assert.deepEqual(keys, ["art", "artist", "audio", "bpm", "collection", "created_at", "duration", "genre", "id", "message", "played", "sender", "setsOk", "title"]);
});

test("track art reads are rate limited per person before any work, and size comes from a fixed list", async () => {
  const fs = await import("node:fs/promises");
  const src = await fs.readFile(new URL("../src/app/api/v1/tracks/[id]/art/route.ts", import.meta.url), "utf8");
  assert.match(src, /allow\("app_track_art", String\(u\.actor_id\), READS_PER_HOUR, 3_600_000\)[\s\S]*fileAccess\(/, "the limit comes before the lookup");
  assert.match(src, /fileAccess\([\s\S]*wantsThumb[\s\S]*wantsLarge[\s\S]*wantsOriginal/, "every size is served only after the access check");
  const a = await user(40);
  const token = await signedIn(a);
  const key = `art/${a}-sizes.png`;
  await putArt(key);
  const id = await track(a, key);
  const odd = await getArt(token, String(id), "?size=huge");
  const plain = await getArt(token, String(id));
  assert.equal(odd.status, plain.status, "an unknown size gets the default answer");
  assert.equal(odd.headers.get("content-type"), plain.headers.get("content-type"));
  const b = await user(41);
  const other = await signedIn(b);
  for (const size of ["large", "original", "thumb"]) {
    const theirs = await getArt(other, String(id), `?size=${size}`);
    const missing = await getArt(other, "99999999", `?size=${size}`);
    assert.equal(theirs.status, 404, size);
    assert.deepEqual(await theirs.json(), await missing.json(), `${size}: another desk's and a missing track answer the same`);
  }
});
