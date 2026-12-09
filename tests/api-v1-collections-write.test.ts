import { test } from "node:test";
import assert from "node:assert/strict";
import { testDataDir } from "./test-db";
import { inRequest } from "./request-scope";

// The app's callout create and settings: bearer only, the desk from the session, the website's own rules and limits,
// named fields only, sharing only while the sharing switch is on, and a per-person limit.
process.env.DATA_DIR = testDataDir("ft-api-v1-callouts-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.S3_BUCKET;
delete process.env.SCAN_URL;
delete process.env.RESEND_API_KEY;
delete process.env.VERCEL_ENV;
delete process.env.ADMIN_EMAILS;

let serial = 0;
async function desk(plan = "pro") {
  const { q, now } = await import("../src/lib/db");
  const t = now();
  const n = ++serial;
  return Number((await q.get<{ id: number }>(
    "INSERT INTO users (email, password_hash, name, handle, plan, kind, tz, created_at, email_verified_at) VALUES (?, 'h', ?, ?, ?, 'dj', 'UTC', ?, ?) RETURNING id",
    `callout${n}@example.test`, `Callout ${n}`, `calloutdesk${n}`, plan, t, t,
  ))!.id);
}

const req = (token: string | null, route: string, method = "GET", body?: unknown) =>
  new Request(`http://localhost${route}`, {
    method,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), "content-type": "application/json" },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });
const run = async (fn: () => Promise<Response>, ip = "203.0.113.80") => (await inRequest(new Map(), ip, fn)).answer as Response;

async function signedIn(id: number) {
  const { issueAppSession } = await import("../src/lib/app-auth");
  const terms = await import("../src/app/api/v1/terms/route");
  const { accessToken } = await issueAppSession(id, "test");
  const state = await (await run(async () => terms.GET(req(accessToken, "/api/v1/terms")))).json();
  await run(async () => terms.POST(req(accessToken, "/api/v1/terms", "POST", { tick: true, hash: state.hash })));
  return accessToken;
}

const list = async (token: string | null) => {
  const { GET } = await import("../src/app/api/v1/collections/route");
  return run(async () => GET(req(token, "/api/v1/collections")));
};
const create = async (token: string | null, body: unknown) => {
  const { POST } = await import("../src/app/api/v1/collections/route");
  return run(async () => POST(req(token, "/api/v1/collections", "POST", body)));
};
const patch = async (token: string | null, id: number, body: unknown) => {
  const { PATCH } = await import("../src/app/api/v1/collections/[id]/route");
  return run(async () => PATCH(req(token, `/api/v1/collections/${id}`, "PATCH", body), { params: Promise.resolve({ id: String(id) }) } as never));
};

const form = (extra: Record<string, unknown> = {}) => ({
  name: "", closesOn: null, tzOffsetMinutes: 0, stopAt: null, wanted: "", bpmMin: null, bpmMax: null, vibe: "", genres: [], sharePrivately: false, ...extra,
});

test("signed out gets the same 401 on list, create and settings", async () => {
  for (const res of [await list(null), await create(null, { name: "x" }), await patch(null, 1, form())]) {
    assert.equal(res.status, 401);
    assert.deepEqual(await res.json(), { error: "Sign in again." });
  }
});

test("the list says what this person may change and which genres the website suggests", async () => {
  const { DEFAULT_GENRES } = await import("../src/lib/plans");
  const pro = await (await list(await signedIn(await desk("pro")))).json();
  assert.equal(pro.canCreate, true);
  assert.equal(pro.canStopAt, true);
  assert.equal(pro.canShare, false, "the sharing switch starts off");
  assert.deepEqual(pro.genres, { suggested: DEFAULT_GENRES, max: 6, maxLength: 40 });
  const free = await (await list(await signedIn(await desk("free")))).json();
  assert.equal(free.canStopAt, false, "a track cap is Pro and Team only");
});

test("create makes a callout on the caller's own desk only, and receiving routes the link to it", async () => {
  const { q } = await import("../src/lib/db");
  const me = await desk();
  const other = await desk();
  const token = await signedIn(me);
  const res = await create(token, { name: "  Late night  ", receiving: true, userId: other, user_id: other });
  assert.equal(res.status, 201);
  const { collection } = await res.json();
  assert.equal(collection.name, "Late night");
  assert.equal(collection.active, true);
  assert.deepEqual(Object.keys(collection).sort(), [
    "active", "bpmMax", "bpmMin", "closed", "closesAt", "covers", "genres", "id", "kept", "name", "sharePrivately", "stopAt", "tracks", "vibe", "waiting", "wanted",
  ].sort(), "named fields only");
  const row = await q.get<{ user_id: number }>("SELECT user_id FROM collections WHERE id = ?", collection.id);
  assert.equal(row!.user_id, me, "the desk comes from the session, never the body");
  assert.equal((await q.get<{ active_collection_id: number }>("SELECT active_collection_id FROM users WHERE id = ?", me))!.active_collection_id, collection.id);
  assert.equal(await q.count("SELECT COUNT(*) AS n FROM collections WHERE user_id = ?", other), 0);
});

test("create needs a name: blank, missing, not text or not JSON is refused with the same words", async () => {
  const token = await signedIn(await desk());
  for (const body of [{ name: "   " }, {}, { name: 42 }, "not json", [1, 2]]) {
    const res = await create(token, body);
    assert.equal(res.status, 400);
    assert.deepEqual(await res.json(), { error: "Name the callout." });
  }
  assert.equal((await create(token, { name: "a".repeat(80) })).status, 201, "a long name is cut to 60, as on the website");
});

test("settings follow the website's rules: whole form saved, values cut or dropped, bpm swapped, six genres", async () => {
  const { q } = await import("../src/lib/db");
  const token = await signedIn(await desk("pro"));
  const { collection } = await (await create(token, { name: "Peak" })).json();
  const res = await patch(token, collection.id, form({
    name: "", closesOn: "2030-01-31", tzOffsetMinutes: 60, stopAt: 50, wanted: "w".repeat(200), bpmMin: 140, bpmMax: 120,
    vibe: "v".repeat(300), genres: ["House", "house", "Techno", "Garage", "Dub", "Disco", "Jungle", "Ambient", 7], sharePrivately: true,
  }));
  assert.equal(res.status, 200);
  const saved = (await res.json()).collection;
  assert.equal(saved.name, "Peak", "a blank name keeps the old one");
  assert.equal(saved.closesAt, Date.parse("2030-01-31T23:59:59Z") + 60 * 60_000);
  assert.equal(saved.stopAt, 50);
  assert.equal(saved.wanted.length, 120);
  assert.equal(saved.vibe.length, 200);
  assert.deepEqual([saved.bpmMin, saved.bpmMax], [120, 140]);
  assert.equal(saved.genres.length, 6);
  assert.equal(saved.sharePrivately, false, "sharing stays off while the sharing switch is off");
  // The whole form each time: a later save with nothing set clears everything but the name.
  const cleared = (await (await patch(token, collection.id, form({ bpmMin: 20, bpmMax: 400, stopAt: 0 }))).json()).collection;
  assert.deepEqual([cleared.closesAt, cleared.stopAt, cleared.wanted, cleared.bpmMin, cleared.bpmMax, cleared.vibe, cleared.genres], [null, null, "", null, null, "", []]);
  assert.equal((await q.get<{ name: string }>("SELECT name FROM collections WHERE id = ?", collection.id))!.name, "Peak");
});

test("sharing privately saves only while the sharing switch is on; a track cap only on Pro and Team", async () => {
  const { q, now } = await import("../src/lib/db");
  const free = await signedIn(await desk("free"));
  const { collection: c1 } = await (await create(free, { name: "Free one" })).json();
  assert.equal((await (await patch(free, c1.id, form({ stopAt: 10 }))).json()).collection.stopAt, null);
  await q.run("INSERT INTO switches (key, on_, updated_at) VALUES ('sharing', 1, ?) ON CONFLICT (key) DO UPDATE SET on_ = 1", now());
  try {
    assert.equal((await (await patch(free, c1.id, form({ sharePrivately: true }))).json()).collection.sharePrivately, true);
    assert.equal((await (await patch(free, c1.id, form({ sharePrivately: "yes" }))).json()).collection.sharePrivately, false, "only true turns it on");
  } finally {
    await q.run("UPDATE switches SET on_ = 0 WHERE key = 'sharing'");
  }
});

test("another desk's callout, a missing one and a bad id get the same 404; a bad date is refused", async () => {
  const theirs = await signedIn(await desk());
  const { collection } = await (await create(theirs, { name: "Theirs" })).json();
  const mine = await signedIn(await desk());
  for (const id of [collection.id, 999_999, Number.NaN]) {
    const res = await patch(mine, id, form({ name: "Taken" }));
    assert.equal(res.status, 404);
    assert.deepEqual(await res.json(), { error: "Callout not found." });
  }
  for (const closesOn of ["31/01/2030", "2030-13-45", 20300131]) {
    const res = await patch(theirs, collection.id, form({ closesOn }));
    assert.equal(res.status, 400);
    assert.deepEqual(await res.json(), { error: "Use a date like 2026-12-31." });
  }
});

test("creates and saves are limited per person: the 31st in a minute is refused with a retry time", async () => {
  const token = await signedIn(await desk());
  for (let i = 0; i < 30; i++) assert.equal((await create(token, { name: `n${i}` })).status, 201);
  const res = await create(token, { name: "one more" });
  assert.equal(res.status, 429);
  assert.equal(res.headers.get("retry-after"), "60");
  assert.deepEqual(await res.json(), { error: "Too many changes. Try again shortly.", retryAfter: 60 });
});

test("a timezone offset outside ±14 hours, or not whole minutes, counts as UTC instead of failing after the write", async () => {
  const { q } = await import("../src/lib/db");
  const token = await signedIn(await desk());
  const { collection } = await (await create(token, { name: "Offsets" })).json();
  const day = Date.parse("2031-06-30T23:59:59Z");
  for (const tzOffsetMinutes of [1e308, 2e11, -1e9, 1.5, 841]) {
    const res = await patch(token, collection.id, form({ closesOn: "2031-06-30", tzOffsetMinutes }));
    assert.equal(res.status, 200, `offset ${tzOffsetMinutes}`);
    assert.equal((await res.json()).collection.closesAt, day);
  }
  const edge = await (await patch(token, collection.id, form({ closesOn: "2031-06-30", tzOffsetMinutes: -840 }))).json();
  assert.equal(edge.collection.closesAt, day - 840 * 60_000, "UTC-14 is still a real offset");
  const { tzOffset } = await import("../src/lib/callout-save");
  assert.deepEqual([tzOffset("60"), tzOffset("x"), tzOffset(null), tzOffset(840)], [60, 0, 0, 840], "the website's form string is read the same way");
  assert.ok(await q.get("SELECT id FROM collections WHERE id = ?", collection.id));
});

test("only plain whole-number ids in range reach the database; the rest get the same 404", async () => {
  const token = await signedIn(await desk());
  const { collection } = await (await create(token, { name: "Ids" })).json();
  const { PATCH } = await import("../src/app/api/v1/collections/[id]/route");
  for (const id of ["1e3", "0x10", ` ${collection.id} `, "99999999999", "2147483648", "0", "-1", `${collection.id}.0`, ""]) {
    const res = await run(async () => PATCH(req(token, "/api/v1/collections/x", "PATCH", form({ name: "No" })), { params: Promise.resolve({ id }) } as never));
    assert.equal(res.status, 404, `id ${JSON.stringify(id)}`);
    assert.deepEqual(await res.json(), { error: "Callout not found." });
  }
});

test("a settings body missing any key is refused, so a partial save can't wipe the rest", async () => {
  const token = await signedIn(await desk("pro"));
  const { collection } = await (await create(token, { name: "Partial" })).json();
  await patch(token, collection.id, form({ stopAt: 20, wanted: "Deep house" }));
  const noGenres: Record<string, unknown> = form();
  delete noGenres.genres;
  for (const body of [{ name: "Only a name" }, noGenres]) {
    const res = await patch(token, collection.id, body);
    assert.equal(res.status, 400);
    assert.deepEqual(await res.json(), { error: "Check the callout's settings." });
  }
  const now = (await (await list(token)).json()).collections.find((c: { id: number }) => c.id === collection.id);
  assert.deepEqual([now.stopAt, now.wanted], [20, "Deep house"], "nothing was cleared");
});
