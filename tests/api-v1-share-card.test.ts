import { test } from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { testDataDir } from "./test-db";
import { inRequest } from "./request-scope";

// The app's share card (board #346): bearer only, the caller's own link and own open callout, the same 404 for
// someone else's callout as for one that doesn't exist, and a PNG with nothing else in the answer.
process.env.DATA_DIR = testDataDir("ft-api-v1-share-card-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.S3_BUCKET;
delete process.env.SCAN_URL;
delete process.env.RESEND_API_KEY;
delete process.env.VERCEL_ENV;
delete process.env.ADMIN_EMAILS;

let serial = 0;
async function user(opts: { verified?: boolean } = {}) {
  const { q, now } = await import("../src/lib/db");
  const t = now();
  const n = ++serial;
  return Number((await q.get<{ id: number }>(
    "INSERT INTO users (email, password_hash, name, handle, plan, kind, tz, created_at, email_verified_at) VALUES (?, 'h', ?, ?, 'pro', 'dj', 'UTC', ?, ?) RETURNING id",
    `card${n}@example.test`, `Card ${n}`, `carddesk${n}`, t, opts.verified === false ? null : t,
  ))!.id);
}

async function callout(desk: number, open = true) {
  const { q, now } = await import("../src/lib/db");
  const id = (await q.get<{ id: number }>("INSERT INTO collections (user_id, name, created_at) VALUES (?, 'Villagers', ?) RETURNING id", desk, now()))!.id;
  if (open) await q.run("UPDATE users SET active_collection_id = ? WHERE id = ?", id, desk);
  return id;
}

const req = (token: string | null, route: string, body?: unknown) =>
  new Request(`http://localhost${route}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const run = async (fn: () => Promise<Response>) => (await inRequest(new Map(), "203.0.113.64", fn)).answer as Response;

async function signedIn(id: number) {
  const { issueAppSession } = await import("../src/lib/app-auth");
  const terms = await import("../src/app/api/v1/terms/route");
  const { accessToken } = await issueAppSession(id, "test");
  const state = await (await run(async () => terms.GET(req(accessToken, "/api/v1/terms")))).json();
  await run(async () => terms.POST(req(accessToken, "/api/v1/terms", { tick: true, hash: state.hash })));
  return accessToken;
}

async function card(token: string | null, query: string) {
  const { GET } = await import("../src/app/api/v1/share-card/route");
  return run(async () => GET(req(token, `/api/v1/share-card${query}`)));
}

test("signed out gets 401 for both kinds", async () => {
  assert.equal((await card(null, "?kind=link&format=story")).status, 401);
  assert.equal((await card(null, "?kind=callout&format=story&id=1")).status, 401);
  assert.equal((await card("not-a-token", "?kind=link&format=story")).status, 401);
});

test("an unconfirmed email gets 403", async () => {
  const token = await signedIn(await user({ verified: false }));
  assert.equal((await card(token, "?kind=link&format=story")).status, 403);
});

test("the link card is a PNG of the right size, with nothing else in the answer", async () => {
  const token = await signedIn(await user());
  for (const [format, height] of [["story", 1920], ["square", 1080]] as const) {
    const res = await card(token, `?kind=link&format=${format}`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("content-type"), "image/png");
    assert.equal(res.headers.get("cache-control"), "private, no-store");
    assert.equal(res.headers.get("content-disposition"), null, "no file name carrying the handle");
    const meta = await sharp(Buffer.from(await res.arrayBuffer())).metadata();
    assert.equal(meta.format, "png");
    assert.equal(meta.width, 1080);
    assert.equal(meta.height, height);
  }
});

test("A can render A's open callout; B's callout and a missing one get the same 404", async () => {
  const a = await user();
  const b = await user();
  const tokenA = await signedIn(a);
  const mine = await callout(a);
  const theirs = await callout(b);
  const ok = await card(tokenA, `?kind=callout&format=square&id=${mine}`);
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get("content-type"), "image/png");
  const other = await card(tokenA, `?kind=callout&format=square&id=${theirs}`);
  const missing = await card(tokenA, "?kind=callout&format=square&id=999999999");
  assert.equal(other.status, 404);
  assert.equal(missing.status, 404);
  assert.deepEqual(await other.json(), await missing.json(), "the same answer whether or not the callout exists");
});

test("only the active callout renders: a second open one gets 409 unavailable; another account's still 404s", async () => {
  const a = await user();
  const b = await user();
  const token = await signedIn(a);
  const second = await callout(a, false);
  await callout(a); // a different one is the active one
  const theirs = await callout(b, false);
  const res = await card(token, `?kind=callout&format=story&id=${second}`);
  assert.equal(res.status, 409);
  assert.equal((await res.json()).reason, "unavailable");
  assert.equal((await card(token, `?kind=callout&format=story&id=${theirs}`)).status, 404);
});

test("a closed or full callout answers 409 with its reason", async () => {
  const { q, now } = await import("../src/lib/db");
  const a = await user();
  const token = await signedIn(a);
  const closed = await callout(a);
  await q.run("UPDATE collections SET closes_at = ? WHERE id = ?", now() - 60_000, closed);
  const res = await card(token, `?kind=callout&format=story&id=${closed}`);
  assert.equal(res.status, 409);
  const body = await res.json();
  assert.deepEqual(Object.keys(body).sort(), ["error", "reason"]);
  assert.equal(body.reason, "closed");
  const full = await callout(a);
  await q.run("UPDATE collections SET full_at = ? WHERE id = ?", now(), full);
  assert.equal((await (await card(token, `?kind=callout&format=story&id=${full}`)).json()).reason, "full");
});

test("bad kind, format or id are refused, and a long query is refused before it's read", async () => {
  const token = await signedIn(await user());
  assert.equal((await card(token, "?kind=poster&format=story")).status, 400);
  assert.equal((await card(token, "?kind=link&format=banner")).status, 400);
  assert.equal((await card(token, "?kind=callout&format=story")).status, 404);
  assert.equal((await card(token, "?kind=callout&format=story&id=1%20OR%201=1")).status, 404);
  assert.equal((await card(token, `?kind=link&format=story&x=${"a".repeat(300)}`)).status, 414);
});

test("the link card prints only what the public link page shows", async () => {
  const { linkCardFields } = await import("../src/lib/callout-card/fields");
  const f = linkCardFields({ name: "Ama K", handle: "amak", tz: "UTC" });
  assert.deepEqual(Object.keys(f).sort(), ["callout", "cjk", "closes", "details", "handle", "link", "name", "target"]);
  assert.equal(f.name, "Ama K");
  assert.equal(f.callout, "");
  assert.equal(f.details, "");
  assert.equal(f.closes, "");
  assert.match(f.target, /\/amak$/);
});

test("20 cards a minute per person, then 429 with Retry-After", async () => {
  const token = await signedIn(await user());
  let last: Response | null = null;
  for (let i = 0; i < 21; i++) last = await card(token, "?kind=callout&format=story&id=1");
  assert.equal(last!.status, 429);
  assert.equal(last!.headers.get("retry-after"), "60");
  assert.equal((await last!.json()).retryAfter, 60);
});

test("theme is night by default, day on request (black with no profile picture), and anything else is refused", async () => {
  const token = await signedIn(await user());
  const pixel = async (res: Response) => {
    const { data } = await sharp(Buffer.from(await res.arrayBuffer())).extract({ left: 540, top: 1900, width: 1, height: 1 }).raw().toBuffer({ resolveWithObject: true });
    return data[0];
  };
  const plain = await card(token, "?kind=link&format=story");
  const night = await card(token, "?kind=link&format=story&theme=night");
  const day = await card(token, "?kind=link&format=story&theme=day");
  assert.equal(plain.status, 200);
  assert.equal(night.status, 200);
  assert.equal(day.status, 200);
  assert.ok((await pixel(plain)) < 60, "missing theme draws night (dark bottom)");
  assert.ok((await pixel(night)) < 60, "night is dark");
  assert.ok((await pixel(day)) < 60, "day with no profile picture is plain black too (owner, 6 Dec)");
  assert.equal((await card(token, "?kind=link&format=story&theme=dusk")).status, 400);
  assert.equal((await card(token, "?kind=link&format=story&theme=")).status, 400);
});

test("a link on a break gets 409 paused, not a card", async () => {
  const { q, now } = await import("../src/lib/db");
  const a = await user();
  const token = await signedIn(a);
  await q.run("UPDATE users SET paused_at = ? WHERE id = ?", now(), a);
  const res = await card(token, "?kind=link&format=story");
  assert.equal(res.status, 409);
  assert.equal((await res.json()).reason, "paused");
});
