import { test } from "node:test";
import assert from "node:assert/strict";
import { testDataDir } from "./test-db";
import { inRequest } from "./request-scope";

// The app's search: bearer only, the caller's own tracks and contacts only, a capped query, a per-person limit, and
// only kind, id, title and detail in the answer.
process.env.DATA_DIR = testDataDir("ft-api-v1-search-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.S3_BUCKET;
delete process.env.SCAN_URL;
delete process.env.RESEND_API_KEY;
delete process.env.VERCEL_ENV;
delete process.env.ADMIN_EMAILS;

let serial = 0;
async function desk() {
  const { q, now } = await import("../src/lib/db");
  const t = now();
  const n = ++serial;
  return Number((await q.get<{ id: number }>(
    "INSERT INTO users (email, password_hash, name, handle, plan, kind, tz, created_at, email_verified_at) VALUES (?, 'h', ?, ?, 'pro', 'dj', 'UTC', ?, ?) RETURNING id",
    `search${n}@example.test`, `Search ${n}`, `searchdesk${n}`, t, t,
  ))!.id);
}

async function track(user: number, sender: string, title: string, artist: string) {
  const { q, now } = await import("../src/lib/db");
  const t = now();
  const s = (await q.get<{ id: number }>(
    "INSERT INTO senders (user_id, email, name, created_at) VALUES (?, ?, ?, ?) RETURNING id",
    user, `${sender.toLowerCase().replace(/\W/g, "")}${++serial}@send.io`, sender, t,
  ))!.id;
  await q.run(
    "INSERT INTO tracks (user_id, sender_id, token, title, artist, original_name, mime, size, created_at, file_key) VALUES (?, ?, ?, ?, ?, 't.wav', 'audio/wav', 1, ?, 'k')",
    user, s, `tok-search-${serial}`, title, artist, t,
  );
}

const req = (token: string | null, route: string, body?: unknown) =>
  new Request(`http://localhost${route}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const run = async (fn: () => Promise<Response>, ip = "203.0.113.70") => (await inRequest(new Map(), ip, fn)).answer as Response;

async function signedIn(id: number) {
  const { issueAppSession } = await import("../src/lib/app-auth");
  const terms = await import("../src/app/api/v1/terms/route");
  const { accessToken } = await issueAppSession(id, "test");
  const state = await (await run(async () => terms.GET(req(accessToken, "/api/v1/terms")))).json();
  await run(async () => terms.POST(req(accessToken, "/api/v1/terms", { tick: true, hash: state.hash })));
  return accessToken;
}

async function search(token: string | null, q: string) {
  const { GET } = await import("../src/app/api/v1/search/route");
  return run(async () => GET(req(token, `/api/v1/search?q=${encodeURIComponent(q)}`)));
}

test("signed out, or with a bad token, gets the same 401 as the other app routes", async () => {
  for (const token of [null, "not-a-token"]) {
    const res = await search(token, "house");
    assert.equal(res.status, 401);
    assert.deepEqual(await res.json(), { error: "Sign in again." });
  }
});

test("a blank query answers no results; 100 characters is searched, 101 is refused", async () => {
  const token = await signedIn(await desk());
  for (const blank of ["", "   "]) {
    const res = await search(token, blank);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { query: "", results: [] });
  }
  assert.equal((await search(token, `  ${"a".repeat(100)}  `)).status, 200, "spaces are trimmed before the cap");
  const long = await search(token, "a".repeat(101));
  assert.equal(long.status, 400);
  assert.deepEqual(await long.json(), { error: "Search is too long." });
});

test("A finds their own tracks and contacts, never B's, with only kind, id, title and detail", async () => {
  const a = await desk();
  const b = await desk();
  await track(a, "Kofi Mensah", "Sunrise Dub", "Ama K");
  await track(b, "Kofi Other", "Sunrise Dub B", "Bee Artist");
  const res = await search(await signedIn(a), "sunrise");
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.deepEqual(Object.keys(body).sort(), ["query", "results"]);
  assert.equal(body.query, "sunrise");
  assert.deepEqual(body.results.map((r: { title: string }) => r.title), ["Ama K - Sunrise Dub"]);
  for (const r of body.results) assert.deepEqual(Object.keys(r).sort(), ["detail", "id", "kind", "title"]);
  const contacts = (await (await search(await signedIn(a), "kofi")).json()).results;
  assert.deepEqual(contacts.map((r: { kind: string; title: string }) => [r.kind, r.title]), [["contact", "Kofi Mensah"]]);
  assert.ok(!JSON.stringify(contacts).includes("Kofi Other"), "B's contact never shows");
});

test("an injection-style query is just words: nothing extra comes back", async () => {
  const a = await desk();
  const b = await desk();
  await track(a, "Only Mine", "Mine", "Me");
  await track(b, "Not Mine", "Theirs", "Them");
  for (const attack of ["' OR 1=1 --", "%", "_", "\\", "x' UNION SELECT id, email, password_hash FROM users --"]) {
    const res = await search(await signedIn(a), attack);
    assert.equal(res.status, 200, attack);
    const body = await res.json();
    assert.ok(!JSON.stringify(body).includes("Theirs") && !JSON.stringify(body).includes("example.test"), `${attack}: nothing of B's or any account`);
  }
});

test("over 30 searches in 10 seconds gets 429 with a retry time", async () => {
  const token = await signedIn(await desk());
  let last: Response | null = null;
  for (let i = 0; i < 31; i++) last = await search(token, `word${i}`);
  assert.equal(last!.status, 429);
  assert.equal(last!.headers.get("Retry-After"), "10");
  assert.deepEqual(await last!.json(), { error: "Too many searches. Try again shortly.", retryAfter: 10 });
});

test("the route names its fields and reuses searchDesk as it is", async () => {
  const fs = await import("node:fs");
  const source = fs.readFileSync("src/app/api/v1/search/route.ts", "utf8");
  assert.match(source, /searchDesk\(u, query\)/);
  assert.match(source, /\(\{ kind, id, title, detail \}\) => \(\{ kind, id, title, detail \}\)/, "href and anything else are left out");
  assert.doesNotMatch(source, /SELECT|q\.(all|get|run)/, "no SQL of its own");
});
