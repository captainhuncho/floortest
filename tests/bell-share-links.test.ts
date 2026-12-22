import { test } from "node:test";
import assert from "node:assert/strict";
import { agreeTerms } from "./agree-terms";
import { testDataDir } from "./test-db";
import { inRequest } from "./request-scope";

// The bell on a team desk: a callout's share-link rows (opens, plays, downloads, requests, warnings) are for the owner
// and A&R / Admins. A Member's bell has the rest of the desk's rows, with its own unread count and pages.
process.env.DATA_DIR = testDataDir("ft-bell-links-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.S3_BUCKET;
delete process.env.RESEND_API_KEY;
delete process.env.VERCEL_ENV;
delete process.env.ADMIN_EMAILS;

const IP = "203.0.113.97";
const T0 = 1_760_000_000_000;
const LISTENER = "lena@listen.test";
const ASKER = "arlo@ask.test";
type Jar = Map<string, string>;
type Item = { id: string; title: string; detail: string; unread: boolean };
type Bell = { items: Item[]; unread: number; next: string | null };

async function person(name: string, twoStep = true) {
  const { q } = await import("../src/lib/db");
  const id = Number((await q.get<{ id: number }>(
    "INSERT INTO users (email, password_hash, name, handle, plan, kind, tz, created_at, email_verified_at, totp_enabled_at) VALUES (?, 'h', ?, ?, 'team', 'dj', 'UTC', ?, ?, ?) RETURNING id",
    `${name}@example.test`, name, `bell${name}`, T0, T0, twoStep ? T0 : null,
  ))!.id);
  await agreeTerms(id);
  const jar: Jar = new Map();
  const { createSession } = await import("../src/lib/auth");
  await inRequest(jar, IP, () => createSession(id));
  return { id, jar };
}
type Person = Awaited<ReturnType<typeof person>>;

const KINDS = ["verified", "listened", "downloaded", "requests_paused", "probed"] as const;
const TRACKS = 4;

/** One desk with every kind of share-link row, each between two new tracks, and one request to join. */
async function world() {
  const { q } = await import("../src/lib/db");
  for (const key of ["teams", "sharing"]) await q.run("INSERT INTO switches (key, on_, updated_at) VALUES (?, 1, ?) ON CONFLICT (key) DO UPDATE SET on_ = 1", key, T0);
  const [owner, member, admin, plainAdmin, other] = [await person("olive"), await person("mina"), await person("ada"), await person("abe", false), await person("otto")];
  const { setDesk } = await import("../src/lib/auth");
  for (const [who, role] of [[member, "member"], [admin, "admin"], [plainAdmin, "admin"]] as const) {
    await q.run("INSERT INTO account_members (account_id, user_id, role, created_at) VALUES (?, ?, ?, ?)", owner.id, who.id, role, T0);
    await inRequest(who.jar, IP, () => setDesk(owner.id));
  }
  const callout = async (desk: number, name: string) => {
    const id = Number((await q.get<{ id: number }>("INSERT INTO collections (user_id, name, created_at) VALUES (?, ?, ?) RETURNING id", desk, name, T0))!.id);
    const link = Number((await q.get<{ id: number }>(
      "INSERT INTO collection_links (collection_id, created_by, token_hash, permission, created_at) VALUES (?, ?, ?, 'listen', ?) RETURNING id", id, desk, `hash-${id}`, T0,
    ))!.id);
    return { id, link };
  };
  const mine = await callout(owner.id, "Warm up");
  const sender = Number((await q.get<{ id: number }>("INSERT INTO senders (user_id, email, name, created_at) VALUES (?, 'sam@send.test', 'Sam', ?) RETURNING id", owner.id, T0))!.id);
  // Newest first the rows run: track, link row, link row, track, ... with two at one time, so pages end among them.
  for (let i = 0; i < TRACKS; i++) {
    const at = T0 + i * 1000;
    const track = Number((await q.get<{ id: number }>(
      "INSERT INTO tracks (user_id, sender_id, collection_id, token, title, artist, original_name, mime, size, created_at, file_key) VALUES (?, ?, ?, ?, ?, 'A', 't.wav', 'audio/wav', 1, ?, ?) RETURNING id",
      owner.id, sender, mine.id, `bell-${i}`, `Track ${i}`, at, `audio/bell-${i}.wav`,
    ))!.id);
    await q.run("INSERT INTO events (user_id, sender_id, track_id, type, detail, created_at) VALUES (?, ?, ?, 'submitted', '', ?)", owner.id, sender, track, at);
  }
  for (const [i, kind] of KINDS.entries())
    await q.run("INSERT INTO link_events (link_id, email, kind, created_at) VALUES (?, ?, ?, ?)", mine.link, LISTENER, kind, T0 + Math.floor(i / 2) * 1000 + (i % 2) * 500);
  await q.run("INSERT INTO link_requests (link_id, collection_id, email, status, created_at) VALUES (?, ?, ?, 'pending', ?)", mine.link, mine.id, ASKER, T0 + 2500);
  // Another desk shares a callout with this desk's account.
  const theirs = await callout(other.id, "Afterhours");
  await q.run("INSERT INTO link_recipients (link_id, kind, value, permission, added_by, added_at) VALUES (?, 'user', ?, 'listen', ?, ?)", theirs.link, String(owner.id), other.id, T0 + 1500);
  return { owner, member, admin, plainAdmin };
}
let made: ReturnType<typeof world> | undefined;
const desk = () => (made ??= world());

/** The website's bell, for the person as their own session signs them in. */
async function site(who: Person, page: { before?: string; limit?: number } = {}) {
  const { requireUser } = await import("../src/lib/auth");
  const { notificationsFor } = await import("../src/lib/notifications");
  const { parseCursor } = await import("../src/lib/bell-cursor");
  const { answer } = await inRequest(who.jar, IP, async () => notificationsFor(await requireUser(), { limit: page.limit, before: page.before ? parseCursor(page.before) : null }), { dropAfter: true });
  return answer as Bell;
}

/** The app's Notifications route on the team's desk. */
async function app(who: Person, deskId: number) {
  const { issueAppSession } = await import("../src/lib/app-auth");
  const { GET } = await import("../src/app/api/v1/notifications/route");
  const { accessToken } = await issueAppSession(who.id, "test");
  const req = new Request("http://localhost/api/v1/notifications", { headers: { authorization: `Bearer ${accessToken}`, "x-floortest-desk": String(deskId) } });
  const res = (await inRequest(new Map(), IP, () => GET(req))).answer as Response;
  assert.equal(res.status, 200);
  return (await res.json()) as Bell;
}

const linkRows = (b: Bell) => b.items.filter((n) => /^[lr]\d/.test(n.id));
const trackTitles = (b: Bell) => b.items.filter((n) => n.id.startsWith("e")).map((n) => n.title);
const newestFirst = Array.from({ length: TRACKS }, (_, i) => `New track: Track ${TRACKS - 1 - i}`);

test("a Member's bell has no share-link rows, on the website and in the app, and its unread count is its own rows", async () => {
  const w = await desk();
  for (const who of [w.member, w.plainAdmin])
    for (const bell of [await site(who), await app(who, w.owner.id)]) {
      assert.deepEqual(linkRows(bell), []);
      const text = JSON.stringify(bell);
      for (const address of [LISTENER, ASKER]) assert.ok(!text.includes(address), address);
      assert.deepEqual(trackTitles(bell), newestFirst, "every new track is there");
      assert.ok(bell.items.some((n) => n.title.includes("shared Afterhours with you")), "and what was shared with the desk");
      assert.equal(bell.unread, TRACKS + 1);
      assert.equal(bell.unread, bell.items.filter((n) => n.unread).length);
    }
});

test("the owner and an A&R / Admin with two-step get every share-link row", async () => {
  const w = await desk();
  for (const who of [w.owner, w.admin])
    for (const bell of [await site(who), await app(who, w.owner.id)]) {
      assert.deepEqual(linkRows(bell).map((n) => n.title).sort(), [
        "A share link for Warm up stopped taking requests",
        `${ASKER} asked to hear Warm up`,
        `${LISTENER} downloaded a track`,
        `${LISTENER} opened Warm up`,
        `${LISTENER} played a track`,
        "Someone may have your share link for Warm up",
      ].sort());
      assert.deepEqual(trackTitles(bell), newestFirst);
      assert.equal(bell.unread, TRACKS + 1 + KINDS.length + 1);
    }
});

test("a Member's bell pages without a gap or a repeat where share-link rows sit between tracks", async () => {
  const w = await desk();
  for (const [who, total] of [[w.member, TRACKS + 1], [w.owner, TRACKS + 1 + KINDS.length + 1]] as const) {
    const ids: string[] = [];
    let unread = 0;
    let before: string | undefined;
    for (let pages = 0; pages < 20; pages++) {
      const bell = await site(who, { before, limit: 2 });
      assert.ok(bell.next === null || bell.items.length === 2, "a page before the last is full");
      ids.push(...bell.items.map((n) => n.id));
      unread += bell.unread;
      if (!bell.next) break;
      before = bell.next;
    }
    assert.equal(ids.length, total);
    assert.equal(new Set(ids).size, total, "each row once");
    assert.equal(unread, total);
  }
});

test("a Member's own desk still shows its share-link rows", async () => {
  const w = await desk();
  const { q } = await import("../src/lib/db");
  const own = Number((await q.get<{ id: number }>("INSERT INTO collections (user_id, name, created_at) VALUES (?, 'Mine', ?) RETURNING id", w.member.id, T0))!.id);
  const link = Number((await q.get<{ id: number }>(
    "INSERT INTO collection_links (collection_id, created_by, token_hash, permission, created_at) VALUES (?, ?, 'hash-own', 'listen', ?) RETURNING id", own, w.member.id, T0,
  ))!.id);
  await q.run("INSERT INTO link_events (link_id, email, kind, created_at) VALUES (?, ?, 'verified', ?)", link, LISTENER, T0);
  const bell = await app(w.member, w.member.id);
  assert.deepEqual(linkRows(bell).map((n) => n.title), [`${LISTENER} opened Mine`]);
});
