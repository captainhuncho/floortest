import { test } from "node:test";
import assert from "node:assert/strict";
import { testDataDir } from "./test-db";
import { inRequest } from "./request-scope";

// The Floor's home numbers in the app (Safety design clear, 29 Nov): the website Floor's counts, read as the person,
// only the caller's own desk, counts only.
process.env.DATA_DIR = testDataDir("ft-api-v1-floor-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.S3_BUCKET;
delete process.env.SCAN_URL;
delete process.env.RESEND_API_KEY;
delete process.env.VERCEL_ENV;
delete process.env.ADMIN_EMAILS;

const DAY = 86_400_000;

async function user(n: number) {
  const { q, now } = await import("../src/lib/db");
  const t = now();
  return Number((await q.get<{ id: number }>(
    "INSERT INTO users (email, password_hash, name, handle, plan, kind, tz, created_at, email_verified_at) VALUES (?, 'h', ?, ?, 'pro', 'dj', 'Africa/Accra', ?, ?) RETURNING id",
    `floor${n}@example.test`, `Floor ${n}`, `floordesk${n}`, t, t,
  ))!.id);
}

async function collection(desk: number, { active = false, closesAt = null as number | null } = {}) {
  const { q, now } = await import("../src/lib/db");
  const id = (await q.get<{ id: number }>("INSERT INTO collections (user_id, name, created_at, closes_at) VALUES (?, ?, ?, ?) RETURNING id", desk, `Callout ${desk}`, now(), closesAt))!.id;
  if (active) await q.run("UPDATE users SET active_collection_id = ? WHERE id = ?", id, desk);
  return id;
}

async function track(desk: number, collectionId: number, { ageDays = 0, decision = null as string | null, decidedDaysAgo = 0 } = {}) {
  const { q, now } = await import("../src/lib/db");
  const t = now();
  const sender = (await q.get<{ id: number }>("INSERT INTO senders (user_id, email, name, created_at) VALUES (?, ?, 'S', ?) RETURNING id", desk, `s${desk}-${Math.random()}@send.io`, t))!.id;
  await q.run(
    "INSERT INTO tracks (user_id, sender_id, token, title, artist, original_name, mime, size, created_at, file_key, collection_id, decision, decided_at) VALUES (?, ?, ?, 'Secret title', 'A', 't.wav', 'audio/wav', 1, ?, ?, ?, ?, ?)",
    desk, sender, `tok-${desk}-${Math.random()}`, t - ageDays * DAY, `audio/${desk}-${Math.random()}.wav`, collectionId, decision, decision ? t - decidedDaysAgo * DAY : null,
  );
}

const req = (token: string | null, route: string, body?: unknown) =>
  new Request(`http://localhost${route}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const run = async (fn: () => Promise<Response>) => (await inRequest(new Map(), "203.0.113.64", fn)).answer as Response;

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

const floor = async (token: string | null) => {
  const route = await import("../src/app/api/v1/floor/route");
  return run(async () => route.GET(req(token, "/api/v1/floor")));
};

test("a new desk is fresh, with zero counts and no open callout", async () => {
  const a = await user(1);
  const res = await floor(await signedIn(a));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "no-store");
  assert.deepEqual(await res.json(), { waiting: 0, stale: 0, keptWeek: 0, receivedWeek: 0, fresh: true, activeCollection: null });
});

test("the numbers match the desk: waiting, past 7 days, this week's kept and received, and the open callout", async () => {
  const a = await user(2);
  const b = await user(3);
  const c = await collection(a, { active: true });
  await track(a, c);
  await track(a, c, { ageDays: 2 });
  await track(a, c, { ageDays: 9 });
  await track(a, c, { ageDays: 1, decision: "kept", decidedDaysAgo: 1 });
  await track(a, c, { ageDays: 20, decision: "kept", decidedDaysAgo: 12 });
  await track(a, c, { ageDays: 3, decision: "passed", decidedDaysAgo: 2 });
  // B's desk: none of this counts for A.
  const bc = await collection(b, { active: true });
  for (let i = 0; i < 4; i++) await track(b, bc, { ageDays: 10 });
  await track(b, bc, { decision: "kept" });

  const res = await floor(await signedIn(a));
  const raw = await res.text();
  assert.ok(!raw.includes("Secret title") && !raw.includes("@send.io"), "counts only");
  const body = JSON.parse(raw);
  assert.deepEqual(Object.keys(body).sort(), ["activeCollection", "fresh", "keptWeek", "receivedWeek", "stale", "waiting"]);
  assert.equal(body.waiting, 3);
  assert.equal(body.stale, 1);
  assert.equal(body.keptWeek, 1);
  assert.equal(body.receivedWeek, 4, "the four that arrived in the last 7 days");
  assert.equal(body.fresh, false);
  assert.deepEqual(body.activeCollection, { id: c, name: `Callout ${a}`, closed: false });

  const bBody = await (await floor(await signedIn(b))).json();
  assert.equal(bBody.waiting, 4);
  assert.equal(bBody.stale, 4);
  assert.equal(bBody.keptWeek, 1);
});

test("a closed callout shows as closed; an active id pointing at another desk's callout shows nothing", async () => {
  const { q, now } = await import("../src/lib/db");
  const a = await user(4);
  const b = await user(5);
  await collection(a, { active: true, closesAt: now() - DAY });
  const body = await (await floor(await signedIn(a))).json();
  assert.equal(body.activeCollection.closed, true);
  const theirs = await collection(b);
  await q.run("UPDATE users SET active_collection_id = ? WHERE id = ?", theirs, a);
  assert.equal((await (await floor(await signedIn(a))).json()).activeCollection, null);
});

test("signed out 401, Terms not ticked 403, and no write methods", async () => {
  const route = await import("../src/app/api/v1/floor/route");
  const a = await user(6);
  assert.equal((await floor(null)).status, 401);
  assert.equal((await floor(await signedIn(a, false))).status, 403);
  assert.deepEqual(Object.keys(route).filter((k) => /^(POST|PUT|PATCH|DELETE)$/.test(k)), []);
});

test("600 reads a person an hour, then 429", async () => {
  const { q, now } = await import("../src/lib/db");
  const a = await user(7);
  const token = await signedIn(a);
  assert.equal((await floor(token)).status, 200);
  // Fill the bucket directly rather than making 600 requests.
  const t = now();
  for (let i = 0; i < 599; i++) await q.run("INSERT INTO rate_events (bucket, key, created_at) VALUES ('app_floor', ?, ?)", String(a), t);
  assert.equal((await floor(token)).status, 429);
});
