import { mock, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { testDataDir } from "./test-db";
import { inRequest } from "./request-scope";

// Listen links from Projects (board #398; Safety design clear, 7 Dec).
process.env.DATA_DIR = testDataDir("ft-music-links-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.S3_BUCKET;
delete process.env.SCAN_URL;
delete process.env.RESEND_API_KEY;
delete process.env.VERCEL_ENV;
delete process.env.VERCEL;
delete process.env.ADMIN_EMAILS;

const DAY = 86_400_000;
let n = 0;
async function user() {
  const { q, now } = await import("../src/lib/db");
  n++;
  const t = now();
  return Number((await q.get<{ id: number }>(
    "INSERT INTO users (email, password_hash, name, handle, plan, kind, tz, created_at, email_verified_at) VALUES (?, 'h', ?, ?, 'pro', 'dj', 'UTC', ?, ?) RETURNING id",
    `links${n}@example.test`, `Links ${n}`, `linksdesk${n}`, t, t,
  ))!.id);
}
async function project(desk: number, name: string, art: string | null = null, deskFolder: number | null = null) {
  const { q, now } = await import("../src/lib/db");
  return Number((await q.get<{ id: number }>("INSERT INTO library_folders (user_id, name, created_at, art_key, desk_folder_id) VALUES (?, ?, ?, ?, ?) RETURNING id", desk, name, now(), art, deskFolder))!.id);
}
async function deskFolder(desk: number, name: string) {
  const { q, now } = await import("../src/lib/db");
  return Number((await q.get<{ id: number }>("INSERT INTO desk_folders (user_id, kind, name, created_at) VALUES (?, 'project', ?, ?) RETURNING id", desk, name, now()))!.id);
}
async function track(desk: number, folder: number | null, title: string) {
  const { q, now } = await import("../src/lib/db");
  const { storage } = await import("../src/lib/storage");
  const key = `audio/${desk}/${Math.random().toString(36).slice(2)}.wav`;
  await (await storage()).put(key, new Uint8Array(1000).fill(7), "audio/wav");
  const id = Number((await q.get<{ id: number }>(
    "INSERT INTO library_tracks (user_id, title, artist, genre, file_key, original_name, mime, size, duration, folder_id, created_at) VALUES (?, ?, 'Artist', 'House', ?, 'private-name.wav', 'audio/wav', 1000, 200, ?, ?) RETURNING id",
    desk, title, key, folder, now(),
  ))!.id);
  return { id, key };
}
async function switches(on: boolean, paused = false) {
  const { setSwitch } = await import("../src/lib/switches");
  const admin = await user();
  await setSwitch("music_links", on, admin);
  await setSwitch("music_links_paused", paused, admin);
}
async function token(id: number) {
  const { issueAppSession } = await import("../src/lib/app-auth");
  const terms = await import("../src/app/api/v1/terms/route");
  const { accessToken } = await issueAppSession(id, "test");
  const state = await (await run(() => terms.GET(new Request("http://localhost/api/v1/terms", { headers: { authorization: `Bearer ${accessToken}` } })))).json();
  await run(() => terms.POST(new Request("http://localhost/api/v1/terms", { method: "POST", headers: { authorization: `Bearer ${accessToken}`, "content-type": "application/json" }, body: JSON.stringify({ tick: true, hash: state.hash }) })));
  return accessToken;
}
const run = async (fn: () => Promise<Response>) => (await inRequest(new Map(), "203.0.113.9", fn)).answer as Response;
const params = <T extends object>(p: T) => ({ params: Promise.resolve(p) }) as never;
const owner = (tok: string, method: string, path: string, body?: unknown) =>
  new Request(`http://localhost${path}`, { method, headers: { authorization: `Bearer ${tok}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
let ipN = 0;
const freshIp = () => `198.51.100.${(++ipN % 250) + 1}`;
const post = (path: string, body: unknown, ip = freshIp()) =>
  new Request(`http://localhost${path}`, { method: "POST", headers: { "content-type": "application/json", "x-real-ip": ip }, body: JSON.stringify(body) });
const get = (path: string, ip = freshIp(), range?: string) => new Request(`http://localhost${path}`, { headers: { "x-real-ip": ip, ...(range ? { range } : {}) } });

const routes = async () => ({
  links: await import("../src/app/api/v1/music-links/route"),
  link: await import("../src/app/api/v1/music-links/[id]/route"),
  open: await import("../src/app/api/listen/open/route"),
  play: await import("../src/app/api/listen/play/route"),
  heard: await import("../src/app/api/listen/heard/route"),
  a: await import("../src/app/api/listen/a/[token]/route"),
  d: await import("../src/app/api/listen/d/[token]/route"),
  i: await import("../src/app/api/listen/i/[token]/route"),
});
async function make(tok: string, body: Record<string, unknown>) {
  const r = await routes();
  const res = await run(() => r.links.POST(owner(tok, "POST", "/api/v1/music-links", body)));
  const j = await res.json();
  return { res, j, secret: j.link ? String(j.link.url).split("#")[1] : "" };
}
const open = async (secret: unknown, ip?: string) => (await routes()).open.POST(post("/api/listen/open", { secret }, ip));
const play = async (secret: string, n: number, ip?: string, playId?: string) =>
  (await routes()).play.POST(post("/api/listen/play", playId === undefined ? { secret, n } : { secret, n, play: playId }, ip));
// Heard runs in a request: it checks who is signed in (website cookie or app token), so the maker is never counted.
// Without a play id given, it starts the track first (/play) and reports that start, as the page does.
// The report is sent as the page sends it, 10 s of listening after the start (the clock moves on 11 s for it), unless
// early is set.
const heard = async (secret: string, n: number, ip?: string, as: { jar?: Map<string, string>; bearer?: string; play?: string | null; early?: boolean } = {}) => {
  const r = await routes();
  const started = as.play === undefined ? await play(secret, n, ip) : null;
  const playId = as.play === undefined ? (started!.ok ? (await started!.json()).play : undefined) : as.play;
  const req = post("/api/listen/heard", playId == null ? { secret, n } : { secret, n, play: playId }, ip);
  if (as.bearer) req.headers.set("authorization", `Bearer ${as.bearer}`);
  if (!as.early) mock.timers.enable({ apis: ["Date"], now: Date.now() + 11_000 });
  try {
    return (await inRequest(as.jar ?? new Map(), ip ?? "203.0.113.9", () => r.heard.POST(req), { dropAfter: true })).answer as Response;
  } finally {
    if (!as.early) mock.timers.reset();
  }
};
const media = async (path: string, range?: string, ip?: string) => {
  const r = await routes();
  const [, , , p, tokenPart] = path.split("/");
  return r[p as "a" | "d" | "i"].GET(get(path, ip, range), params({ token: tokenPart }));
};

test("switched off: making links and opening them both answer as if there were none", async () => {
  await switches(false);
  const a = await user();
  const tok = await token(a);
  const p = await project(a, "Off");
  await track(a, p, "One");
  const { res } = await make(tok, { kind: "project", itemId: p });
  assert.equal(res.status, 404);
  const o = await open("A".repeat(32));
  assert.equal(o.status, 404);
});

test("the account holder makes a link: the address once, then never again; the list carries no secret", async () => {
  await switches(true);
  const a = await user();
  const tok = await token(a);
  const p = await project(a, "Demo EP");
  await track(a, p, "First");
  await track(a, p, "Second");
  const { res, j, secret } = await make(tok, { kind: "project", itemId: p, fromName: "Kofi", message: "For the Friday set", allowDownload: false });
  assert.equal(res.status, 201);
  assert.match(j.link.url, /\/listen#[A-Za-z0-9_-]{32}$/);
  assert.ok(j.link.expiresAt - Date.now() > 13.9 * DAY && j.link.expiresAt - Date.now() <= 14 * DAY, "14 days by default");
  const { q } = await import("../src/lib/db");
  const row = await q.get<{ id_hash: string }>("SELECT id_hash FROM music_links WHERE id = ?", j.link.id);
  assert.notEqual(row!.id_hash, secret, "only a hash is kept");
  const list = await (await run(async () => (await routes()).links.GET(owner(tok, "GET", "/api/v1/music-links")))).json();
  const text = JSON.stringify(list);
  assert.ok(!text.includes(secret) && !text.includes(row!.id_hash), "the list never shows the address or its hash");
  assert.equal(list.links[0].itemName, "Demo EP");
  assert.equal(list.links[0].tracks, 2);
  assert.equal(list.links[0].status, "active");
});

test("two people: one can't see, change, cancel or link the other's music", async () => {
  await switches(true);
  const a = await user();
  const b = await user();
  const [ta, tb] = [await token(a), await token(b)];
  const p = await project(a, "Private");
  const t = await track(a, p, "Mine");
  const { j } = await make(ta, { kind: "project", itemId: p });
  const r = await routes();
  assert.equal((await make(tb, { kind: "project", itemId: p })).res.status, 404, "can't link another desk's project");
  assert.equal((await make(tb, { kind: "track", itemId: t.id })).res.status, 404, "or track");
  assert.equal((await run(() => r.link.PATCH(owner(tb, "PATCH", "/x", { days: 7 }), params({ id: String(j.link.id) })))).status, 404);
  assert.equal((await run(() => r.link.DELETE(owner(tb, "DELETE", "/x"), params({ id: String(j.link.id) })))).status, 404);
  const listB = await (await run(() => r.links.GET(owner(tb, "GET", "/api/v1/music-links")))).json();
  assert.equal(listB.links.length, 0);
  const { q } = await import("../src/lib/db");
  assert.equal((await q.get<{ revoked_at: number | null }>("SELECT revoked_at FROM music_links WHERE id = ?", j.link.id))!.revoked_at, null, "still live");
});

test("only the account holder: a teammate or staff viewing the desk can't make or manage links", async () => {
  const { linkOwner } = await import("../src/lib/music-links");
  const u = { id: 5, actor_id: 5 } as never;
  assert.ok(linkOwner(u), "the holder on their own desk");
  assert.equal(linkOwner({ id: 5, actor_id: 9 } as never), null, "a teammate working the desk");
  assert.equal(linkOwner(null), null);
  const src = fs.readFileSync("src/lib/music-link-owner.ts", "utf8");
  assert.match(src, /if \(!app && \(await viewingAs\(\)\)\) return fail\("Only the account holder can send links\.", 403\);/, "staff viewing a desk are refused before any read");
  assert.match(src, /return linkOwner\(u\) \?\? fail\("Only the account holder can send links\.", 403\);/);
});

test("From and message: trimmed, no control or direction characters, shown as plain text", async () => {
  await switches(true);
  const a = await user();
  const tok = await token(a);
  const t = await track(a, null, "Loose");
  const payload = "<script>alert(1)</script><img src=x onerror=alert(1)>";
  const { secret } = await make(tok, { kind: "track", itemId: t.id, fromName: `  ‮moC.\u200Bkna\uFEFFB\u0007 ${"x".repeat(80)}`, message: payload });
  const j = await (await open(secret)).json();
  assert.ok(!/[‪-‮⁦-⁩\u0000-\u001F\u200B-\u200D\uFEFF]/.test(j.from), "no direction, control or zero-width characters");
  assert.ok([...j.from].length <= 60);
  assert.equal(j.message, payload, "kept as the sender's own text, never turned into markup");
  // The same cleaning as every other saved name and message: line breaks stay in a message, joined emoji stay whole.
  const family = "\u{1F468}\u200D\u{1F469}\u200D\u{1F467}";
  const second = await make(tok, { kind: "track", itemId: t.id, fromName: `Ama\nMensah ${family}`, message: "Two mixes:\r\n  1. Club\u0000\n  2. Radio\u202E" });
  const shown = await (await open(second.secret)).json();
  assert.equal(shown.from, `Ama Mensah ${family}`);
  assert.equal(shown.message, "Two mixes:\n  1. Club\n  2. Radio");
});

test("the recipient sees only the page's fields; unknown and cancelled look the same; expired says only that", async () => {
  await switches(true);
  const a = await user();
  const tok = await token(a);
  const p = await project(a, "Fields");
  await track(a, p, "Only");
  const { j: made, secret } = await make(tok, { kind: "project", itemId: p, fromName: "Ama" });
  const res = await open(secret);
  assert.equal(res.status, 200);
  const j = await res.json();
  assert.deepEqual(Object.keys(j).sort(), ["allowDownload", "cover", "expiresAt", "from", "kind", "message", "pausedToday", "title", "tracks"]);
  assert.deepEqual(Object.keys(j.tracks[0]).sort(), ["artist", "duration", "n", "title"]);
  assert.ok(!JSON.stringify(j).includes("private-name"), "no file names");
  assert.equal(res.headers.get("set-cookie"), null, "no cookies");
  for (const [h, v] of [["cache-control", "no-store"], ["referrer-policy", "no-referrer"], ["x-frame-options", "DENY"], ["x-content-type-options", "nosniff"]]) assert.equal(res.headers.get(h), v);
  assert.match(res.headers.get("x-robots-tag")!, /noindex/);
  assert.match(res.headers.get("content-security-policy")!, /default-src 'self'; frame-ancestors 'none'/);

  const unknown = await open("B".repeat(32));
  const r = await routes();
  await run(() => r.link.DELETE(owner(tok, "DELETE", "/x"), params({ id: String(made.link.id) })));
  const cancelled = await open(secret);
  assert.equal(unknown.status, 404);
  assert.equal(cancelled.status, 404);
  assert.equal(await unknown.text(), await cancelled.text(), "same body");
  assert.deepEqual([...unknown.headers.keys()].sort(), [...cancelled.headers.keys()].sort(), "same headers");
  assert.equal((await open("not a link")).status, 404);

  const { secret: s2, j: m2 } = await make(tok, { kind: "project", itemId: p });
  const { q } = await import("../src/lib/db");
  await q.run("UPDATE music_links SET expires_at = ? WHERE id = ?", Date.now() - 1000, m2.link.id);
  const expired = await open(s2);
  assert.equal(expired.status, 410);
  assert.deepEqual(await expired.json(), { expired: true });
  await q.run("UPDATE music_links SET revoked_at = ? WHERE id = ?", Date.now(), m2.link.id);
  assert.equal((await open(s2)).status, 404, "cancelled wins over expired");
});

test("the link only shrinks: later tracks never appear; moved, deleted or held-back tracks drop out", async () => {
  await switches(true);
  const a = await user();
  const tok = await token(a);
  const p = await project(a, "Shrink");
  const other = await project(a, "Elsewhere");
  const t1 = await track(a, p, "Stays");
  const t2 = await track(a, p, "Moves");
  const t3 = await track(a, p, "Deleted");
  const t4 = await track(a, p, "Held");
  const { secret } = await make(tok, { kind: "project", itemId: p });
  await track(a, p, "Added later");
  const { q, now } = await import("../src/lib/db");
  await q.run("UPDATE library_tracks SET folder_id = ? WHERE id = ?", other, t2.id);
  await q.run("DELETE FROM library_tracks WHERE id = ?", t3.id);
  await q.run("INSERT INTO file_digests (file_key, sha256, size, checked_at, status) VALUES (?, 'x', 1000, ?, 'mismatch')", t4.key, now());
  const j = await (await open(secret)).json();
  assert.deepEqual(j.tracks.map((x: { title: string }) => x.title), ["Stays"]);
  assert.ok(t1.id);
});

test("a folder link covers the folder's projects as they were; a project moved out drops out", async () => {
  await switches(true);
  const a = await user();
  const tok = await token(a);
  const f = await deskFolder(a, "Summer");
  const p1 = await project(a, "One", null, f);
  const p2 = await project(a, "Two", null, f);
  await track(a, p1, "A");
  await track(a, p2, "B");
  const { secret, res } = await make(tok, { kind: "folder", itemId: f });
  assert.equal(res.status, 201);
  const { q } = await import("../src/lib/db");
  await q.run("UPDATE library_folders SET desk_folder_id = NULL WHERE id = ?", p2);
  const j = await (await open(secret)).json();
  assert.equal(j.title, "Summer");
  assert.deepEqual(j.tracks.map((x: { title: string }) => x.title), ["A"]);
});

test("playback: each range request checks the link again; cancel stops the next one; addresses expire", async () => {
  await switches(true);
  const a = await user();
  const tok = await token(a);
  const t = await track(a, null, "Play me");
  const { secret, j: made } = await make(tok, { kind: "track", itemId: t.id });
  const pr = await play(secret, 1);
  assert.equal(pr.status, 200);
  const { audio, download } = await pr.json();
  assert.equal(download, null, "listen only by default");
  // The address is one sealed token: no plain id, key or secret. A bare digit check ("3" in a random token) failed by
  // chance about once in a few hundred runs, so the id is checked as the sealed text it would appear in.
  const sealed = audio.match(/^\/api\/listen\/a\/([A-Za-z0-9_-]{40,120})$/)?.[1];
  assert.ok(sealed, "the address is one opaque token");
  const raw = Buffer.from(sealed, "base64url").toString("latin1");
  assert.ok(!raw.includes(`.${t.id}.`) && !audio.includes(t.key) && !audio.includes(secret), "the address holds no id, key or secret");
  const part = await media(audio, "bytes=0-99");
  assert.equal(part.status, 206);
  assert.equal(part.headers.get("content-type"), "audio/wav");
  assert.equal(part.headers.get("x-content-type-options"), "nosniff");
  assert.equal((await part.arrayBuffer()).byteLength, 100);

  const { mediaAddress, readAddress } = await import("../src/lib/music-links");
  const exp = Date.now() + 60_000;
  const addr = mediaAddress("a", made.link.id, t.id, exp);
  assert.ok(readAddress("a", addr, exp - 1000), "works until its time");
  assert.equal(readAddress("a", addr, exp + 1000), null, "not after");
  assert.equal(readAddress("d", addr, exp - 1000), null, "an audio address can't be used to download");
  assert.equal(readAddress("a", addr.slice(0, -2) + (addr.endsWith("A") ? "BB" : "AA"), exp - 1000), null, "a changed address is refused");

  const r = await routes();
  await run(() => r.link.DELETE(owner(tok, "DELETE", "/x"), params({ id: String(made.link.id) })));
  assert.equal((await media(audio, "bytes=100-199")).status, 404, "the next range after cancel is refused");
});

test("downloads: only when the sender allows it, with a safe file name", async () => {
  await switches(true);
  const a = await user();
  const tok = await token(a);
  const { q } = await import("../src/lib/db");
  const t = await track(a, null, "Name");
  await q.run("UPDATE library_tracks SET title = ? WHERE id = ?", 'Bad "name"\r\n/../x\\y', t.id);
  const off = await make(tok, { kind: "track", itemId: t.id });
  const { mediaAddress } = await import("../src/lib/music-links");
  const forged = mediaAddress("d", off.j.link.id, t.id, Date.now() + 600_000);
  assert.equal((await media(`/api/listen/d/${forged}`)).status, 404, "no download while downloads are off, even with a valid address");
  const on = await make(tok, { kind: "track", itemId: t.id, allowDownload: true });
  const { download } = await (await play(on.secret, 1)).json();
  const res = await media(download);
  assert.equal(res.status, 200);
  const cd = res.headers.get("content-disposition")!;
  assert.match(cd, /^attachment; filename="[^"\r\n\\/]*"; filename\*=UTF-8''/);
  assert.ok(!/[\r\n]/.test(cd));
  assert.equal((await q.get<{ downloads: number }>("SELECT downloads FROM music_links WHERE id = ?", on.j.link.id))!.downloads, 1);
});

test("downloads: a range on a download address still sends the whole file, counts, and hits the caps", async () => {
  await switches(true);
  const a = await user();
  const tok = await token(a);
  const { q } = await import("../src/lib/db");
  const { LIMITS } = await import("../src/lib/music-links");
  const t = await track(a, null, "Ranged");
  const on = await make(tok, { kind: "track", itemId: t.id, allowDownload: true });
  const { download } = await (await play(on.secret, 1, "10.9.9.9")).json();
  const first = await media(download, "bytes=-5", "10.9.9.9");
  assert.equal(first.status, 200, "a suffix range on a download gets the whole file");
  assert.equal(first.headers.get("content-range"), null);
  for (let i = 1; i < LIMITS.downloadIp[0]; i++) assert.equal((await media(download, i % 2 ? "bytes=1-" : undefined, "10.9.9.9")).status, 200);
  assert.equal((await q.get<{ downloads: number }>("SELECT downloads FROM music_links WHERE id = ?", on.j.link.id))!.downloads, LIMITS.downloadIp[0], "every download request counts");
  assert.equal((await media(download, "bytes=-5", "10.9.9.9")).status, 429, "a suffix range is refused once the cap is reached");
  assert.equal((await media(download, "bytes=1-", "10.9.9.9")).status, 429, "an open range is refused once the cap is reached");
  assert.equal((await media(download, undefined, "10.9.9.9")).status, 429);
});

test("caps: 20 live links per account; a link pauses for the day after 500 plays", async () => {
  await switches(true);
  const a = await user();
  const tok = await token(a);
  const t = await track(a, null, "Cap");
  const { q, now } = await import("../src/lib/db");
  for (let i = 0; i < 20; i++)
    await q.run("INSERT INTO music_links (id_hash, user_id, kind, item_id, created_at, expires_at) VALUES (?, ?, 'track', ?, ?, ?)", `h-${a}-${i}`, a, t.id, now(), now() + DAY);
  const over = await make(tok, { kind: "track", itemId: t.id });
  assert.equal(over.res.status, 409);
  assert.match(over.j.error, /limit of live links/);
  await q.run("UPDATE music_links SET revoked_at = ? WHERE user_id = ?", now(), a);
  const { secret, j } = await make(tok, { kind: "track", itemId: t.id });
  await q.run("UPDATE music_links SET plays_day = ?, plays_today = 500 WHERE id = ?", Math.floor(now() / DAY), j.link.id);
  const paused = await play(secret, 1);
  assert.equal(paused.status, 410);
  assert.deepEqual(await paused.json(), { paused: true });
  assert.equal((await (await open(secret)).json()).pausedToday, true);
  await q.run("UPDATE music_links SET plays_day = ? WHERE id = ?", Math.floor(now() / DAY) - 1, j.link.id);
  assert.equal((await play(secret, 1)).status, 200, "a new UTC day starts again");
});

test("pause all: every link answers that it isn't available, without cancelling anything", async () => {
  await switches(true);
  const a = await user();
  const tok = await token(a);
  const t = await track(a, null, "Paused");
  const { secret } = await make(tok, { kind: "track", itemId: t.id });
  const { audio } = await (await play(secret, 1)).json();
  await switches(true, true);
  assert.equal((await open(secret)).status, 404);
  assert.equal((await play(secret, 1)).status, 404);
  assert.equal((await media(audio)).status, 404);
  await switches(true, false);
  assert.equal((await open(secret)).status, 200, "back when the pause ends");
});

test("extend: from now, at most 30 days, never for a cancelled link", async () => {
  await switches(true);
  const a = await user();
  const tok = await token(a);
  const t = await track(a, null, "Extend");
  const { j } = await make(tok, { kind: "track", itemId: t.id, days: 1 });
  const r = await routes();
  const ext = await (await run(() => r.link.PATCH(owner(tok, "PATCH", "/x", { days: 30 }), params({ id: String(j.link.id) })))).json();
  assert.ok(ext.expiresAt - Date.now() <= 30 * DAY && ext.expiresAt - Date.now() > 29.9 * DAY);
  assert.equal((await run(() => r.link.PATCH(owner(tok, "PATCH", "/x", { days: 60 }), params({ id: String(j.link.id) })))).status, 400);
  await run(() => r.link.DELETE(owner(tok, "DELETE", "/x"), params({ id: String(j.link.id) })));
  assert.equal((await run(() => r.link.PATCH(owner(tok, "PATCH", "/x", { days: 7 }), params({ id: String(j.link.id) })))).status, 409);
  assert.equal((await make(tok, { kind: "track", itemId: t.id, days: 2 })).res.status, 400, "only 1, 7, 14 or 30 days");
});

test("retention: play records go after 3 days, ended links after 90", async () => {
  await switches(true);
  const a = await user();
  const t = await track(a, null, "Keep");
  const { q, now } = await import("../src/lib/db");
  const { purgeMusicLinks, PLAY_LOG_DAYS, LINK_KEEP_DAYS } = await import("../src/lib/music-links");
  const link = Number((await q.get<{ id: number }>("INSERT INTO music_links (id_hash, user_id, kind, item_id, created_at, expires_at) VALUES (?, ?, 'track', ?, ?, ?) RETURNING id", `keep-${a}`, a, t.id, now(), now() + DAY))!.id);
  const old = Number((await q.get<{ id: number }>("INSERT INTO music_links (id_hash, user_id, kind, item_id, created_at, expires_at) VALUES (?, ?, 'track', ?, ?, ?) RETURNING id", `old-${a}`, a, t.id, now() - 200 * DAY, now() - (LINK_KEEP_DAYS + 1) * DAY))!.id);
  await q.run("INSERT INTO music_link_plays (link_id, track_id, ip_hash, at) VALUES (?, ?, 'x', ?), (?, ?, 'y', ?)", link, t.id, now() - (PLAY_LOG_DAYS + 1) * DAY, link, t.id, now() - DAY);
  const T = now();
  const MIN = 60_000;
  const playEdge = T - PLAY_LOG_DAYS * DAY;
  const keepEdge = T - LINK_KEEP_DAYS * DAY;
  await q.run("INSERT INTO music_link_plays (link_id, track_id, ip_hash, at) VALUES (?, ?, 'inside', ?), (?, ?, 'past', ?)", link, t.id, playEdge + MIN, link, t.id, playEdge - MIN);
  const mk = async (tag: string, expires: number, revoked: number | null) =>
    Number((await q.get<{ id: number }>("INSERT INTO music_links (id_hash, user_id, kind, item_id, created_at, expires_at, revoked_at) VALUES (?, ?, 'track', ?, ?, ?, ?) RETURNING id", `${tag}-${a}`, a, t.id, T - 200 * DAY, expires, revoked))!.id);
  const expiredInside = await mk("exp-in", keepEdge + MIN, null);
  const expiredPast = await mk("exp-past", keepEdge - MIN, null);
  const cancelledLongAgo = await mk("can-old", T + DAY, keepEdge - MIN);
  const cancelledRecently = await mk("can-new", T + DAY, keepEdge + MIN);
  await purgeMusicLinks(T);
  assert.deepEqual((await q.all<{ ip_hash: string }>("SELECT ip_hash FROM music_link_plays WHERE link_id = ? ORDER BY ip_hash", link)).map((r) => r.ip_hash), ["inside", "y"]);
  assert.equal(await q.get("SELECT 1 FROM music_links WHERE id = ?", old), undefined, "an old ended link is gone");
  assert.ok(await q.get("SELECT 1 FROM music_links WHERE id = ?", link), "a live one stays");
  assert.ok(await q.get("SELECT 1 FROM music_links WHERE id = ?", expiredInside), "a link that ended just inside 90 days stays");
  assert.equal(await q.get("SELECT 1 FROM music_links WHERE id = ?", expiredPast), undefined, "a link that ended just past 90 days is gone");
  assert.equal(await q.get("SELECT 1 FROM music_links WHERE id = ?", cancelledLongAgo), undefined, "cancelled over 90 days ago is gone, even with time left on it");
  assert.ok(await q.get("SELECT 1 FROM music_links WHERE id = ?", cancelledRecently), "cancelled under 90 days ago stays");
  const retention = fs.readFileSync("src/lib/retention.ts", "utf8");
  assert.match(retention, /musicLinks: await purgeMusicLinks\(t\)/, "runs with the daily clean-up");
});

test("the link's address never reaches the logs", async () => {
  await switches(true);
  const a = await user();
  const tok = await token(a);
  const t = await track(a, null, "Quiet");
  const said: string[] = [];
  const keep = { log: console.log, info: console.info, warn: console.warn, error: console.error };
  for (const k of ["log", "info", "warn", "error"] as const) console[k] = (...x: unknown[]) => void said.push(x.map(String).join(" "));
  try {
    const { secret } = await make(tok, { kind: "track", itemId: t.id });
    await open(secret);
    await play(secret, 1);
    await open(secret.slice(0, 31) + (secret.endsWith("A") ? "B" : "A"));
    assert.ok(said.every((l) => !l.includes(secret)), "never logged");
    assert.ok(said.some((l) => /\[listen\] failed lookups/.test(l)), "failed lookups are counted");
  } finally {
    Object.assign(console, keep);
  }
});

test("the From name can be changed or cleared by the account holder, on a live or expired link, never a cancelled one", async () => {
  await switches(true);
  const a = await user();
  const b = await user();
  const [ta, tb] = [await token(a), await token(b)];
  const t = await track(a, null, "Named");
  const { secret, j } = await make(ta, { kind: "track", itemId: t.id, fromName: "Old name" });
  const r = await routes();
  const patch = (tok: string, body: unknown) => run(() => r.link.PATCH(owner(tok, "PATCH", "/x", body), params({ id: String(j.link.id) })));
  const set = await patch(ta, { fromName: "  ‮evil⁦ Kofi\u0007 <script>x</script> " });
  assert.equal(set.status, 200);
  const shown = (await (await open(secret)).json()).from;
  assert.equal(shown, "evil Kofi <script>x</script>", "stripped of direction and control characters, kept as plain text");
  assert.equal((await (await open(secret)).json()).from, shown, "the recipient sees the new name");
  assert.equal((await patch(ta, { fromName: "" })).status, 200);
  assert.equal((await (await open(secret)).json()).from, "", "cleared");
  assert.equal((await patch(ta, { fromName: "Back" })).status, 200);
  assert.equal((await patch(ta, { fromName: null })).status, 200);
  assert.equal((await (await open(secret)).json()).from, "", "null clears it too");
  assert.equal((await patch(ta, { fromName: "x".repeat(61) })).status, 400, "too long is refused");
  assert.equal((await patch(ta, { fromName: "\u{1F3B5}".repeat(61) })).status, 400);
  const notes = await patch(ta, { fromName: "\u{1F3B5}".repeat(60) });
  assert.equal(notes.status, 200, "an emoji counts as one character");
  assert.equal((await patch(ta, { fromName: "Ok", plan: "pro" })).status, 400, "unknown fields are refused");
  assert.equal((await patch(tb, { fromName: "Not mine" })).status, 404, "another person gets the same answer as not found");
  const { q } = await import("../src/lib/db");
  await q.run("UPDATE music_links SET expires_at = ? WHERE id = ?", Date.now() - 1000, j.link.id);
  assert.equal((await patch(ta, { fromName: "Expired ok" })).status, 200, "an expired link can still be changed");
  assert.ok(await q.get("SELECT 1 FROM music_link_events WHERE link_id = ? AND kind = 'edited'", j.link.id), "logged");
  await run(() => r.link.DELETE(owner(ta, "DELETE", "/x"), params({ id: String(j.link.id) })));
  assert.equal((await patch(ta, { fromName: "Too late" })).status, 409, "a cancelled link can't be changed");
});

test("every listen response sends its own strict policy, and the proxy doesn't replace it", async () => {
  await switches(true);
  const a = await user();
  const tok = await token(a);
  const t = await track(a, null, "Headers");
  const { secret } = await make(tok, { kind: "track", itemId: t.id });
  const { audio } = await (await play(secret, 1)).json();
  const check = (res: Response, what: string) => {
    assert.match(res.headers.get("content-security-policy") ?? "", /^default-src 'self'; frame-ancestors 'none'/, `${what}: own CSP`);
    assert.equal(res.headers.get("x-frame-options"), "DENY", `${what}: XFO`);
    assert.equal(res.headers.get("x-content-type-options"), "nosniff", `${what}: nosniff`);
    assert.equal(res.headers.get("set-cookie"), null, `${what}: no cookies`);
  };
  const ok = await open(secret);
  assert.equal(ok.status, 200);
  check(ok, "200");
  const missing = await open("C".repeat(32));
  assert.equal(missing.status, 404);
  check(missing, "404");
  const part = await media(audio, "bytes=0-9");
  assert.equal(part.status, 206);
  check(part, "206");
  const bad = await media(audio, "bytes=5000-6000");
  assert.equal(bad.status, 416);
  check(bad, "416");
  const { NextRequest } = await import("next/server");
  const { proxy } = await import("../src/proxy");
  assert.equal((await proxy(new NextRequest("https://floortest.app/api/listen/open", { method: "POST" }))).headers.get("content-security-policy"), null, "the proxy leaves the route's policy alone");
  assert.match((await proxy(new NextRequest("https://floortest.app/api/listenx"))).headers.get("content-security-policy") ?? "", /frame-ancestors 'none'/, "a look-alike path keeps the page policy");
  assert.match((await proxy(new NextRequest("https://floortest.app/api/listen/nope/x"))).headers.get("content-security-policy") ?? "", /frame-ancestors 'none'/, "an unknown listen path keeps the page policy");
  assert.match(ok.headers.get("content-security-policy") ?? "", /; sandbox$/, "JSON and media only: sandboxed");
});

const HIDDEN = /[\u200B-\u200D\uFEFF\u202A-\u202E\u2066-\u2069]/;

test("names a recipient sees: no direction characters or zero-width spaces, in the page or the download name", async () => {
  await switches(true);
  const a = await user();
  const tok = await token(a);
  const { q } = await import("../src/lib/db");
  const t = await track(a, null, "Plain");
  await q.run("UPDATE library_tracks SET title = ?, artist = ? WHERE id = ?", "\u202Eevil\u200B Track\uFEFF", "Art\u2066ist", t.id);
  const { secret } = await make(tok, { kind: "track", itemId: t.id, allowDownload: true });
  const j = await (await open(secret)).json();
  assert.equal(j.title, "evil Track");
  assert.deepEqual([j.tracks[0].title, j.tracks[0].artist], ["evil Track", "Artist"]);
  const { download } = await (await play(secret, 1)).json();
  const cd = (await media(download)).headers.get("content-disposition")!;
  assert.ok(!HIDDEN.test(decodeURIComponent(cd.split("''")[1])), "the download name carries none either");
  assert.match(cd, /filename="evil Track\.(mp3|wav)"/);
});

test("audio is metered: per listener per link each hour, and whole-file starts per link each day", async () => {
  await switches(true);
  const a = await user();
  const tok = await token(a);
  const { q, now } = await import("../src/lib/db");
  const { LIMITS } = await import("../src/lib/music-links");
  const t = await track(a, null, "Metered");
  const { secret } = await make(tok, { kind: "track", itemId: t.id });
  const { audio } = await (await play(secret, 1)).json();
  const fill = async (bucket: string, n: number) => {
    const { key } = (await q.get<{ key: string }>("SELECT key FROM rate_events WHERE bucket = ? ORDER BY id DESC LIMIT 1", bucket))!;
    for (let i = 0; i < n; i++) await q.run("INSERT INTO rate_events (bucket, key, created_at) VALUES (?,?,?)", bucket, key, now());
  };
  assert.equal((await media(audio, undefined, "10.7.7.7")).status, 200);
  await fill("listen_audio_ip", LIMITS.audioIp[0]);
  assert.equal((await media(audio, "bytes=5-", "10.7.7.7")).status, 429, "any range counts against the listener's hourly cap");
  assert.equal((await media(audio, "bytes=0-9", "10.7.7.8")).status, 206, "another listener isn't affected");
  await fill("listen_audio_link", LIMITS.audioLinkFirst[0]);
  assert.equal((await media(audio, undefined, "10.7.7.9")).status, 429, "whole-file starts stop for the day once the link's cap is reached");
  assert.equal((await media(audio, "bytes=0-9", "10.7.7.9")).status, 429, "a start at byte 0 counts as a whole-file start");
  assert.equal((await media(audio, "bytes=-100000000", "10.7.7.9")).status, 429, "a suffix range counts as a whole-file start");
  assert.equal((await media(audio, "bytes=5-9", "10.7.7.9")).status, 206, "seeking inside a track already playing still works");
});

test("open and play: a body over 1 KB is refused without reading it, and the per-address limit comes first", async () => {
  await switches(true);
  const r = await routes();
  let pulls = 0;
  const big = (headers: Record<string, string>) =>
    new Request("http://localhost/api/listen/open", {
      method: "POST",
      headers: { "content-type": "application/json", "x-real-ip": "10.6.6.6", ...headers },
      body: new ReadableStream({ pull(c) { pulls++; c.enqueue(new Uint8Array(600).fill(32)); if (pulls > 10) c.close(); } }),
      duplex: "half",
    } as RequestInit);
  assert.equal((await r.open.POST(big({ "content-length": "5000" }))).status, 404);
  assert.ok(pulls <= 1, "a stated size over the limit isn't read");
  pulls = 0;
  assert.equal((await r.open.POST(big({}))).status, 404);
  assert.ok(pulls <= 3, "an unstated body stops being read once it passes the limit");
  const src = fs.readFileSync("src/lib/music-links.ts", "utf8");
  for (const fn of ["openLink", "listenTarget"]) {
    const body = src.slice(src.indexOf(`async function ${fn}(`), src.indexOf("\n}\n", src.indexOf(`async function ${fn}(`)));
    assert.ok(body.indexOf("listen_post_ip") > 0 && body.indexOf("listen_post_ip") < body.indexOf("readBody("), `${fn}: the address limit runs before the body is read`);
  }
});

test("the live-link cap holds when links are made at the same moment", async () => {
  await switches(true);
  const a = await user();
  const tok = await token(a);
  const { q, now } = await import("../src/lib/db");
  const t = await track(a, null, "Race");
  for (let i = 0; i < 19; i++)
    await q.run("INSERT INTO music_links (id_hash, user_id, kind, item_id, created_at, expires_at) VALUES (?, ?, 'track', ?, ?, ?)", `race-${a}-${i}`, a, t.id, now(), now() + DAY);
  const results = await Promise.all([1, 2, 3].map(() => make(tok, { kind: "track", itemId: t.id })));
  assert.deepEqual(results.map((x) => x.res.status).sort(), [201, 409, 409]);
});

test("a play counts only once 10 s are heard, each start its own, and the link's maker sees it in the bell as Someone", async () => {
  await switches(true);
  const { q } = await import("../src/lib/db");
  const { notificationsFor } = await import("../src/lib/notifications");
  const a = await user();
  const other = await user();
  const tok = await token(a);
  const t = await track(a, null, "Heard me");
  const { secret, j } = await make(tok, { kind: "track", itemId: t.id });
  const counts = async () => (await q.get<{ plays: number; logged: number }>(
    "SELECT l.plays, (SELECT COUNT(*)::int FROM music_link_plays p WHERE p.link_id = l.id) AS logged FROM music_links l WHERE l.id = ?",
    j.link.id,
  ))!;

  // Pressing play gives the audio and counts nothing.
  assert.equal((await play(secret, 1)).status, 200);
  assert.deepEqual([Number((await counts()).plays), Number((await counts()).logged)], [0, 0], "a start isn't a play");
  // Each start that reaches 10 s heard is its own play.
  for (let i = 0; i < 3; i++) assert.deepEqual(await (await heard(secret, 1)).json(), { ok: true });
  assert.deepEqual([Number((await counts()).plays), Number((await counts()).logged)], [3, 3]);
  assert.equal((await heard(secret, 9)).status, 404, "a track not on the link");
  assert.equal((await heard("x".repeat(32), 1)).status, 404, "an unknown link");

  const row = async (id: number, actor: number) => {
    const u = await q.get<Record<string, unknown>>("SELECT * FROM users WHERE id = ?", id);
    return notificationsFor({ ...u, id, actor_id: actor } as never);
  };
  const mine = (await row(a, a)).items.filter((n) => n.id.startsWith("p"));
  assert.equal(mine.length, 3, "one bell row per play");
  assert.ok(mine.every((n) => n.title === "Someone played “Heard me”" && n.detail === "through your listen link"));
  assert.equal((await row(other, other)).items.filter((n) => n.id.startsWith("p")).length, 0, "another desk sees none");
  assert.equal((await row(a, other)).items.filter((n) => n.id.startsWith("p")).length, 0, "a teammate on the desk sees none");

  // At the day's cap a heard play isn't counted (a start made before the cap still answers paused); with the feature
  // off nothing answers and the bell shows none.
  const before = (await (await play(secret, 1)).json()).play;
  await q.run("UPDATE music_links SET plays_day = ?, plays_today = 500 WHERE id = ?", Math.floor(Date.now() / DAY), j.link.id);
  assert.equal((await heard(secret, 1, undefined, { play: before })).status, 410);
  await switches(false);
  assert.equal((await heard(secret, 1)).status, 404);
  assert.equal((await row(a, a)).items.filter((n) => n.id.startsWith("p")).length, 0);
  await switches(true);
});

test("the link's maker listening never counts: not signed in on the website, not in the app; a stranger still counts", async () => {
  await switches(true);
  const { q } = await import("../src/lib/db");
  const { createSession } = await import("../src/lib/auth");
  const a = await user();
  const stranger = await user();
  const tok = await token(a);
  const t = await track(a, null, "Mine");
  const { secret, j } = await make(tok, { kind: "track", itemId: t.id });
  const counts = async () => {
    const r = (await q.get<{ plays: number; logged: number }>(
      "SELECT l.plays, (SELECT COUNT(*)::int FROM music_link_plays p WHERE p.link_id = l.id) AS logged FROM music_links l WHERE l.id = ?",
      j.link.id,
    ))!;
    return [Number(r.plays), Number(r.logged)];
  };
  const makerJar = new Map<string, string>();
  await inRequest(makerJar, "203.0.113.9", () => createSession(a));
  const strangerJar = new Map<string, string>();
  await inRequest(strangerJar, "203.0.113.9", () => createSession(stranger));

  // Same answer as a counted play, but nothing is stored: no play, no log row, so no bell row.
  assert.deepEqual(await (await heard(secret, 1, undefined, { jar: makerJar })).json(), { ok: true });
  assert.deepEqual(await (await heard(secret, 1, undefined, { bearer: tok })).json(), { ok: true });
  assert.deepEqual(await counts(), [0, 0], "the maker's own plays are not counted");

  assert.deepEqual(await (await heard(secret, 1, undefined, { jar: strangerJar })).json(), { ok: true });
  assert.deepEqual(await (await heard(secret, 1)).json(), { ok: true });
  assert.deepEqual(await counts(), [2, 2], "a signed-in stranger and an anonymous listener both count");
});

test("a heard report counts only for the start /play gave it, once; a resume keeps its id; /open says what kind was sent", async () => {
  await switches(true);
  const { q } = await import("../src/lib/db");
  const a = await user();
  const tok = await token(a);
  const ep = await project(a, "Two");
  await track(a, ep, "One");
  await track(a, ep, "Two");
  const { secret, j } = await make(tok, { kind: "project", itemId: ep });
  const plays = async () => Number((await q.get<{ plays: number }>("SELECT plays FROM music_links WHERE id = ?", j.link.id))!.plays);
  assert.equal((await (await open(secret)).json()).kind, "project");

  const first = (await (await play(secret, 1)).json()).play;
  assert.match(first, /^[A-Za-z0-9_-]{40,120}$/, "an opaque id");
  // Sealed, not just scrambled: it decrypts to this link, yet its bytes never spell the plain address or the secret.
  // (A bare digit check flaked: random base64url text sometimes contains the link id's digits by chance.)
  const { readAddress } = await import("../src/lib/music-links");
  const sealed = readAddress("p", first);
  assert.equal(sealed?.linkId, j.link.id, "it is this link's play id");
  const plain = `p.${j.link.id}.${sealed!.trackId}.`;
  assert.ok(!Buffer.from(first, "base64url").toString("latin1").includes(plain) && !first.includes(plain), "it holds no readable id");
  assert.ok(!first.includes(secret), "it holds no secret");
  // A resume after the audio address ran out sends the id back and gets the same one; a fresh start gets a new one.
  assert.equal((await (await play(secret, 1, undefined, first)).json()).play, first);
  assert.notEqual((await (await play(secret, 1)).json()).play, first);
  // Track 1's id given for track 2 isn't honoured: track 2 gets its own.
  assert.notEqual((await (await play(secret, 2, undefined, first)).json()).play, first);

  // No id, a made-up one, or another track's: the same answer, nothing counted.
  for (const bad of [null, "z".repeat(60), first] as const) {
    const n = bad === first ? 2 : 1;
    assert.deepEqual(await (await heard(secret, n, undefined, { play: bad })).json(), { ok: true });
  }
  assert.equal(await plays(), 0, "nothing counted without the start's own id");
  // The right id counts once, however often it's sent.
  for (let i = 0; i < 3; i++) assert.deepEqual(await (await heard(secret, 1, undefined, { play: first })).json(), { ok: true });
  assert.equal(await plays(), 1);
  // A resumed start reuses its id, so it doesn't count again.
  const resumed = (await (await play(secret, 1, undefined, first)).json()).play;
  await heard(secret, 1, undefined, { play: resumed });
  assert.equal(await plays(), 1);
  // An id that has run out counts nothing.
  const { mediaAddress } = await import("../src/lib/music-links");
  const t2 = (await q.get<{ id: number }>("SELECT id FROM library_tracks WHERE user_id = ? AND title = 'One'", a))!.id;
  const old = mediaAddress("p" as never, j.link.id, t2, Date.now() - 1);
  await heard(secret, 1, undefined, { play: old });
  assert.equal(await plays(), 1);
});

test("a heard sent straight after /play counts nothing; the same id 10 s later counts", async () => {
  await switches(true);
  const { q } = await import("../src/lib/db");
  const a = await user();
  const tok = await token(a);
  const t = await track(a, null, "Wait for it");
  const { secret, j } = await make(tok, { kind: "track", itemId: t.id });
  const plays = async () => Number((await q.get<{ plays: number }>("SELECT plays FROM music_links WHERE id = ?", j.link.id))!.plays);
  const id = (await (await play(secret, 1)).json()).play;
  assert.deepEqual(await (await heard(secret, 1, undefined, { play: id, early: true })).json(), { ok: true });
  assert.equal(await plays(), 0, "too soon: two quick calls make no play");
  // The early report didn't use up the id: sent again after 10 s, it counts.
  assert.deepEqual(await (await heard(secret, 1, undefined, { play: id })).json(), { ok: true });
  assert.equal(await plays(), 1);
});

test("a download name is cut to 120 without splitting an emoji, so the header can always be written", async () => {
  const { downloadName } = await import("../src/lib/music-links");
  const name = downloadName(`${"a".repeat(119)}\u{1F3B5}${"b".repeat(20)}`, "audio/mpeg");
  assert.equal(name, `attachment; filename="${"a".repeat(119)}.mp3"; filename*=UTF-8''${"a".repeat(119)}.mp3`);
});
