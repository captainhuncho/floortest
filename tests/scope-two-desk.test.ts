import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { testDataDir } from "./test-db";
import { inRequest } from "./request-scope";

// Scope hardening: desk A's reads never show desk B's tracks, senders, collections or counts, even for a person who
// works both desks, and even for an old row whose sender or collection belongs to another desk. The same-desk
// constraints only check new rows, so this test drops them to stand in for rows from before they existed.
process.env.DATA_DIR = testDataDir("ft-scope-two-desk-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.S3_BUCKET;
delete process.env.SCAN_URL;
delete process.env.RESEND_API_KEY;
delete process.env.VERCEL_ENV;
delete process.env.ADMIN_EMAILS;

const T0 = 1_700_000_000_000;
let n = 0;

async function world() {
  const { q } = await import("../src/lib/db");
  await q.run("ALTER TABLE tracks DROP CONSTRAINT IF EXISTS tracks_sender_same_desk");
  await q.run("ALTER TABLE tracks DROP CONSTRAINT IF EXISTS tracks_collection_same_desk");
  await q.run("ALTER TABLE events DROP CONSTRAINT IF EXISTS events_sender_same_desk");
  const user = async (h: string) =>
    (await q.get<{ id: number }>(
      "INSERT INTO users (email, password_hash, name, handle, plan, kind, tz, email_verified_at, created_at) VALUES (?, 'h', ?, ?, 'team', 'dj', 'UTC', ?, ?) RETURNING id",
      `${h}@scope.io`, h, h, T0, T0,
    ))!.id;
  const a = await user(`scopea${++n}`);
  const b = await user(`scopeb${n}`);
  const both = await user(`scopem${n}`);
  for (const desk of [a, b]) await q.run("INSERT INTO account_members (account_id, user_id, role, created_at) VALUES (?, ?, 'member', ?)", desk, both, T0);
  const sender = async (desk: number, name: string) =>
    (await q.get<{ id: number }>("INSERT INTO senders (user_id, email, name, created_at) VALUES (?, ?, ?, ?) RETURNING id", desk, `${name.toLowerCase()}${n}@send.io`, name, T0))!.id;
  const collection = async (desk: number, name: string) =>
    (await q.get<{ id: number }>("INSERT INTO collections (user_id, name, created_at) VALUES (?, ?, ?) RETURNING id", desk, name, T0))!.id;
  const track = async (desk: number, senderId: number, title: string, collectionId: number | null = null) =>
    (await q.get<{ id: number }>(
      "INSERT INTO tracks (user_id, sender_id, collection_id, token, title, artist, original_name, mime, size, created_at, file_key, message) VALUES (?, ?, ?, ?, ?, 'Artist', 't.wav', 'audio/wav', 1, ?, 'k', 'hello') RETURNING id",
      desk, senderId, collectionId, `tok-scope-${++n}`, title, T0 + n,
    ))!.id;
  const aSender = await sender(a, "Akua Own");
  const bSender = await sender(b, "Bright Other");
  const aCollection = await collection(a, "A callout");
  const bCollection = await collection(b, "B secret callout");
  const aTrack = await track(a, aSender, "Own groove", aCollection);
  const bTrack = await track(b, bSender, "Other groove", bCollection);
  // Old rows that cross desks: on A with B's sender, on A in B's collection, on B in A's collection, an A event naming B's sender.
  const crossSender = await track(a, bSender, "Crossed groove");
  const crossCollection = await track(a, aSender, "Filed groove", bCollection);
  await track(b, bSender, "Their groove in A's callout", aCollection);
  await q.run("INSERT INTO events (user_id, sender_id, track_id, type, detail, created_at) VALUES (?, ?, ?, 'reply', 'crossed reply', ?)", a, bSender, crossSender, T0);
  return { a, b, both, aSender, bSender, aCollection, bCollection, aTrack, bTrack, crossSender, crossCollection };
}

const nothingOfB = (value: unknown, where: string) => {
  const text = JSON.stringify(value);
  for (const word of ["Bright Other", "brightother", "B secret callout", "Other groove", "Their groove"]) assert.ok(!text.includes(word), `${where}: shows ${word}`);
};

test("search on desk A, as its owner or a member of both desks, never shows desk B's tracks, senders or contacts", async () => {
  const w = await world();
  const { searchDesk } = await import("../src/lib/search");
  for (const actor of [w.a, w.both]) {
    for (const words of ["groove", "bright", "other", "secret", "brightother"]) {
      const hits = await searchDesk({ id: w.a, actor_id: actor }, words);
      nothingOfB(hits, `search "${words}" as ${actor === w.a ? "owner" : "member of both"}`);
    }
    const own = await searchDesk({ id: w.a, actor_id: actor }, "own groove");
    assert.equal(own[0]?.id, w.aTrack, "A's own track still found, first");
    assert.ok(!own.some((h) => h.kind === "track" && h.id === w.crossSender), "a track whose sender is on another desk isn't shown with that sender");
  }
});

test("a contact's history on desk A never counts or lists desk B's tracks or replies, even for B's sender", async () => {
  const w = await world();
  const { contactHistory } = await import("../src/lib/contact");
  for (const actor of [w.a, w.both]) {
    const h = await contactHistory(actor, w.a, w.bSender, 50);
    assert.ok(!h.tracks.some((t) => t.id === w.bTrack), "B's own track never listed");
    nothingOfB(h, "history of B's sender on desk A");
    assert.equal(h.sent, h.tracks.length, "counted only what desk A holds");
  }
  const own = await contactHistory(w.both, w.a, w.aSender, 50);
  assert.ok(own.tracks.some((t) => t.id === w.aTrack));
});

test("desk A's callout counts and list never include desk B's tracks or callouts", async () => {
  const w = await world();
  const { asPerson } = await import("../src/lib/db");
  const { collectionsFor } = await import("../src/lib/desk");
  for (const actor of [w.a, w.both]) {
    const list = await asPerson(actor, () => collectionsFor(w.a));
    assert.deepEqual(list.map((c) => c.id), [w.aCollection], "only A's callouts");
    assert.equal(Number(list[0].count), 1, "B's track filed in A's callout isn't counted");
  }
});

test("the app's queue on desk A shows no sender or callout from desk B", async () => {
  const w = await world();
  const { issueAppSession } = await import("../src/lib/app-auth");
  const terms = await import("../src/app/api/v1/terms/route");
  const queue = await import("../src/app/api/v1/queue/route");
  const run = async (fn: () => Promise<Response>) => (await inRequest(new Map(), "203.0.113.80", fn)).answer as Response;
  const req = (token: string, route: string, body?: unknown) =>
    new Request(`http://localhost${route}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const { accessToken } = await issueAppSession(w.a, "test");
  const state = await (await run(() => terms.GET(req(accessToken, "/api/v1/terms")))).json();
  await run(() => terms.POST(req(accessToken, "/api/v1/terms", { tick: true, hash: state.hash })));
  const body = await (await run(() => queue.GET(req(accessToken, "/api/v1/queue")))).json();
  nothingOfB(body, "app queue");
  assert.ok(body.tracks.some((t: { id: number }) => t.id === w.aTrack), "A's own track is there");
  const filed = body.tracks.find((t: { id: number }) => t.id === w.crossCollection);
  assert.equal(filed?.collection ?? null, null, "a track filed in B's callout shows no callout name");
});

test("every desk read joins senders, callouts and tracks on the same desk, and the Send lookup is rate limited", () => {
  const read = (p: string) => fs.readFileSync(p, "utf8");
  const files = [
    "src/lib/search.ts", "src/lib/contact.ts", "src/lib/desk.ts", "src/lib/notifications.ts", "src/app/api/v1/queue/route.ts",
    "src/app/dashboard/contacts/page.tsx", "src/app/dashboard/review/page.tsx", "src/app/dashboard/list/SubmissionsList.tsx",
    "src/app/dashboard/collections/[id]/page.tsx", "src/app/dashboard/prepare/KeptCards.tsx", "src/app/dashboard/activity/page.tsx",
    "src/app/dashboard/floor/page.tsx",
  ];
  const loose = [
    /JOIN senders s ON s\.id = [te]\.sender_id(?! AND s\.user_id = [te]\.user_id)/,
    /JOIN collections c ON c\.id = t\.collection_id(?! AND c\.user_id = [te]\.user_id)/,
    /JOIN tracks t ON t\.id = e\.track_id(?! AND t\.user_id = e\.user_id)/,
    /LEFT JOIN tracks t ON t\.sender_id = s\.id(?! AND t\.user_id = s\.user_id)/,
  ];
  for (const file of files) for (const pattern of loose) assert.doesNotMatch(read(file), pattern, `${file}: ${pattern}`);
  const counts = read("src/lib/desk.ts").match(/FROM tracks t WHERE t\.collection_id = c\.id(?! AND t\.user_id = c\.user_id)/);
  assert.equal(counts, null, "callout counts name the callout's desk");
  const contact = read("src/lib/contact.ts");
  assert.equal((contact.match(/user_id = \?/g) ?? []).length, 4, "every contact-history read names the desk");
  const review = read("src/app/dashboard/review/page.tsx");
  assert.doesNotMatch(review, /t\.\*|to_jsonb\(s\)/, "the open track's columns are named");
  assert.doesNotMatch(review, /"token"|"token_sealed"/, "the receipt token isn't read");
  assert.match(read("src/app/dashboard/actions/desk.ts"), /allow\("send_lookup", String\(u\.actor_id\), LOOKUPS_PER_HOUR, HOUR_MS\)/);
});

test("the Sent history shows to the account holder only, never to a teammate working on that desk", async () => {
  const w = await world();
  const { q } = await import("../src/lib/db");
  const { sentBy } = await import("../src/lib/sent");
  // A sends a track to B from their account.
  const holder = await q.get<{ email: string }>("SELECT email FROM users WHERE id = ?", w.a);
  const asSender = (await q.get<{ id: number }>("INSERT INTO senders (user_id, email, name, created_at, account_id) VALUES (?, ?, 'A sends', ?, ?) RETURNING id", w.b, holder!.email, T0, w.a))!.id;
  const sent = (await q.get<{ id: number }>(
    "INSERT INTO tracks (user_id, sender_id, token, title, artist, original_name, mime, size, created_at, file_key) VALUES (?, ?, 'tok-scope-sent', 'Holder send', 'A', 't.wav', 'audio/wav', 1, ?, 'k') RETURNING id",
    w.b, asSender, T0,
  ))!.id;
  const desk = { id: w.a, email: holder!.email, email_verified_at: T0 };
  assert.deepEqual((await sentBy({ ...desk, actor_id: w.a })).map((r) => r.id), [sent], "the holder sees their send");
  await q.run("UPDATE account_members SET role = 'admin' WHERE account_id = ? AND user_id = ?", w.a, w.both);
  assert.deepEqual(await sentBy({ ...desk, actor_id: w.both }), [], "an admin teammate on the holder's desk sees none");
});
