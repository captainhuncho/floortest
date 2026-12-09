import { test } from "node:test";
import assert from "node:assert/strict";
import { testDataDir } from "./test-db";
import { inRequest } from "./request-scope";

// Collection covers in the app (Safety design clear, 29 Nov): the website's pick (own artwork, then the newest tracks
// with artwork, at most four), only from the person's own rows, as links to the app's image routes, never a storage key.
process.env.DATA_DIR = testDataDir("ft-api-v1-collection-covers-");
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
    `cov${n}@example.test`, `Cov ${n}`, `covdesk${n}`, t, t,
  ))!.id);
}

async function collection(desk: number, artKey: string | null = null) {
  const { q, now } = await import("../src/lib/db");
  return (await q.get<{ id: number }>("INSERT INTO collections (user_id, name, created_at, art_key) VALUES (?, ?, ?, ?) RETURNING id", desk, `C ${Math.random()}`, now(), artKey))!.id;
}

let clock = 1_800_000_000_000;
async function track(desk: number, collectionId: number, artKey: string | null, deleted = false) {
  const { q } = await import("../src/lib/db");
  const t = clock++;
  const sender = (await q.get<{ id: number }>("INSERT INTO senders (user_id, email, name, created_at) VALUES (?, ?, 'S', ?) RETURNING id", desk, `s${desk}-${Math.random()}@send.io`, t))!.id;
  return (await q.get<{ id: number }>(
    "INSERT INTO tracks (user_id, sender_id, token, title, artist, original_name, mime, size, created_at, file_key, art_key, collection_id, deleted_at) VALUES (?, ?, ?, 'T', 'A', 't.wav', 'audio/wav', 1, ?, ?, ?, ?, ?) RETURNING id",
    desk, sender, `tok-${desk}-${Math.random()}`, t, `audio/${desk}-${Math.random()}.wav`, artKey, collectionId, deleted ? t : null,
  ))!.id;
}

const req = (token: string | null, route: string, body?: unknown) =>
  new Request(`http://localhost${route}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const run = async (fn: () => Promise<Response>) => (await inRequest(new Map(), "203.0.113.63", fn)).answer as Response;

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

const list = async (token: string) => {
  const route = await import("../src/app/api/v1/collections/route");
  return run(async () => route.GET(req(token, "/api/v1/collections")));
};
const getArt = async (token: string | null, id: string, query = "") => {
  const route = await import("../src/app/api/v1/collections/[id]/art/route");
  return run(async () => route.GET(req(token, `/api/v1/collections/${id}/art${query}`), { params: Promise.resolve({ id }) } as never));
};
async function putArt(key: string) {
  const { storage } = await import("../src/lib/storage");
  await (await storage()).put(key, PNG, "image/png");
}

test("covers: own artwork first, then the newest tracks with artwork, at most four, as hashed app links", async () => {
  const a = await user(1);
  const token = await signedIn(a);
  const own = `collection-art/${a}-own-secret.webp`;
  const c = await collection(a, own);
  const t1 = await track(a, c, `art/${a}-t1-secret.png`);
  await track(a, c, null);
  const t2 = await track(a, c, `art/${a}-t2-secret.jpg`);
  await track(a, c, `art/${a}-gone-secret.png`, true);
  await track(a, c, `art/${a}-odd-secret.svg`);
  const t3 = await track(a, c, `art/${a}-t3-secret.webp`);
  const t4 = await track(a, c, `art/${a}-t4-secret.png`);
  const empty = await collection(a);

  const res = await list(token);
  assert.equal(res.status, 200);
  const raw = await res.text();
  assert.ok(!raw.includes("secret") && !raw.includes("art_key") && !raw.includes("collection-art/"), "no storage key anywhere");
  const rows = JSON.parse(raw).collections as { id: number; covers: string[] }[];
  const hash = /\?v=[0-9a-f]{12}$/;
  const got = rows.find((r) => r.id === c)!.covers;
  assert.equal(got.length, 4, "at most four");
  assert.ok(got[0].startsWith(`/api/v1/collections/${c}/art?v=`) && hash.test(got[0]), "own artwork first");
  assert.deepEqual(got.slice(1).map((u) => u.split("?")[0]), [t4, t3, t2].map((id) => `/api/v1/tracks/${id}/art`), "newest tracks next, skipping no-art, deleted and non-image");
  assert.ok(got.every((u) => hash.test(u)));
  assert.ok(!got.some((u) => u.includes(`/tracks/${t1}/`)), "the fifth falls off");
  assert.deepEqual(rows.find((r) => r.id === empty)!.covers, []);
  assert.deepEqual(Object.keys(rows[0]).sort(), ["active", "bpmMax", "bpmMin", "closed", "closesAt", "covers", "genres", "id", "kept", "name", "sharePrivately", "stopAt", "tracks", "vibe", "waiting", "wanted"]);
});

test("no leak across desks: the database refuses a track in another desk's collection, and each side sees only its own", async () => {
  const a = await user(2);
  const b = await user(3);
  const ta = await signedIn(a);
  const tb = await signedIn(b);
  const bCol = await collection(b);
  // The cross-desk case can't exist: tracks_collection_same_desk refuses it.
  await assert.rejects(track(a, bCol, `art/${a}-stray.png`), /tracks_collection_same_desk/);
  const bOwn = await collection(b, `collection-art/${b}-b.webp`);
  const bTrack = await track(b, bOwn, `art/${b}-bt.png`);
  const aCol = await collection(a, `collection-art/${a}-a.webp`);
  const aTrack = await track(a, aCol, `art/${a}-at.png`);

  const aRaw = await (await list(ta)).text();
  assert.ok(!aRaw.includes(`/collections/${bCol}/`) && !aRaw.includes(`/collections/${bOwn}/`) && !aRaw.includes(`/tracks/${bTrack}/`), "A sees none of B's");
  assert.ok(aRaw.includes(`/collections/${aCol}/`) && aRaw.includes(`/tracks/${aTrack}/`));
  const bRaw = await (await list(tb)).text();
  assert.ok(!bRaw.includes(`/collections/${aCol}/`) && !bRaw.includes(`/tracks/${aTrack}/`), "B sees none of A's");
  assert.ok(bRaw.includes(`/collections/${bOwn}/`) && bRaw.includes(`/tracks/${bTrack}/`));
});

test("collection art: own served with safe headers and a private thumb; everything else one 404", async () => {
  const { q, now } = await import("../src/lib/db");
  const a = await user(4);
  const b = await user(5);
  const ta = await signedIn(a);
  const ownKey = `collection-art/${a}-mine.png`;
  await putArt(ownKey);
  const mine = await collection(a, ownKey);

  const res = await getArt(ta, String(mine));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "image/png");
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  assert.equal(res.headers.get("content-disposition"), "inline");
  assert.equal(res.headers.get("content-security-policy"), "sandbox; default-src 'none'");
  assert.equal(res.headers.get("cache-control"), "private, max-age=240");
  const thumb = await getArt(ta, String(mine), "?size=thumb");
  assert.equal(thumb.status, 200);
  assert.equal(thumb.headers.get("content-type"), "image/webp");
  assert.match(thumb.headers.get("cache-control") ?? "", /^private/);

  const bKey = `collection-art/${b}-theirs.png`;
  await putArt(bKey);
  const theirs = await collection(b, bKey);
  const noArt = await collection(a);
  const held = `collection-art/${a}-held.png`;
  await putArt(held);
  const heldCol = await collection(a, held);
  await q.run("INSERT INTO file_digests (file_key, sha256, size, checked_at, status) VALUES (?, '', 0, ?, 'mismatch')", held, now());
  const svg = `collection-art/${a}-x.svg`;
  await putArt(svg);
  const svgCol = await collection(a, svg);

  const answers: string[] = [];
  for (const id of [theirs, noArt, heldCol, svgCol].map(String).concat(["999999", "1e3", "-1", "01", "abc"])) {
    const r = await getArt(ta, id);
    assert.equal(r.status, 404, `id ${id}`);
    answers.push(await r.text());
  }
  assert.equal(new Set(answers).size, 1, "one answer for every miss");
});

test("signed out gets 401 and Terms not ticked gets 403, on both routes", async () => {
  const a = await user(6);
  const key = `collection-art/${a}-t.png`;
  await putArt(key);
  const c = String(await collection(a, key));
  assert.equal((await getArt(null, c)).status, 401);
  const unticked = await signedIn(a, false);
  assert.equal((await getArt(unticked, c)).status, 403);
  assert.equal((await list(unticked)).status, 403);
});
