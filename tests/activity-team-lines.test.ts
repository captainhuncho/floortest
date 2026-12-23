import { test } from "node:test";
import assert from "node:assert/strict";
import { agreeTerms } from "./agree-terms";
import { stubBrowserParts } from "./browser-parts";
import { testDataDir } from "./test-db";
import { inRequest } from "./request-scope";
import type { AuditAction } from "../src/lib/audit";

// Activity on a team desk, on the website and in the app: a teammate reads whole sentences where an entry's detail is
// left out, and an entry about the team names nobody (Design, approved by the owner, 22 Dec). The account holder's own
// lines keep their words, their detail and who did it.
process.env.DATA_DIR = testDataDir("ft-activity-lines-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.S3_BUCKET;
delete process.env.RESEND_API_KEY;
delete process.env.VERCEL_ENV;
delete process.env.ADMIN_EMAILS;

stubBrowserParts();

const IP = "203.0.113.98";
const T = 1_760_000_000_000;
type Jar = Map<string, string>;
type Who = { kind: string; name: string };
type Line = { what: string; detail: string | null; who: string | null };

async function person(name: string, twoStep = true) {
  const { q } = await import("../src/lib/db");
  const id = Number((await q.get<{ id: number }>(
    "INSERT INTO users (email, password_hash, name, handle, plan, kind, tz, created_at, email_verified_at, totp_enabled_at) VALUES (?, 'h', ?, ?, 'team', 'dj', 'UTC', ?, ?, ?) RETURNING id",
    `${name.toLowerCase()}@example.test`, name, `lines${name.toLowerCase()}`, T, T, twoStep ? T : null,
  ))!.id);
  await agreeTerms(id);
  const jar: Jar = new Map();
  const { createSession } = await import("../src/lib/auth");
  await inRequest(jar, IP, () => createSession(id));
  return { id, name, jar };
}
type Person = Awaited<ReturnType<typeof person>>;

/** What was saved, and what a teammate reads for it: [action, saved detail, line, who did it]. Oldest first. */
const TEAM: readonly [AuditAction, string, string][] = [
  ["team_invited", "guest@example.test (member)", "Invited someone to the team"],
  ["team_joined", "mina@example.test", "Someone joined the team"],
  ["team_removed", "gone@example.test", "Removed someone from the team"],
  ["team_left", "left@example.test", "Someone left the team"],
  ["team_role", "member 12 → admin", "Changed a role"],
  ["team_callouts_on", "Lena (user 12)", "Let a member run callouts"],
  ["team_callouts_off", "Lena (user 12)", "Stopped a member running callouts"],
  ["team_invite_revoked", "invite 4", "Cancelled an invite"],
];
const INVITES = ["team_invited", "team_invite_revoked"];
const OTHER: readonly [AuditAction, string, string][] = [
  ["collection_activated", "Secret Folder", "Changed where new tracks go"],
  ["link_rerouted", "Secret Folder (Old Folder closed)", "Link moved on its own"],
  ["reply_approval_set", "on", "Changed reply approval"],
  ["shared", "share link 9 reset", "Changed a share link"],
  ["kept", "A – Gone", "Kept a track"],
  ["kept", "batch · 1 track", "Kept a track"],
  ["kept", "batch · 4 tracks", "Kept 4 tracks"],
  ["kept", "release · 3 tracks", "Kept 3 tracks"],
  ["kept", "batch · 0 tracks", "Kept 0 tracks"],
  ["passed", "A – Gone", "Marked a track not for me"],
  ["passed", "release · 12 tracks", "Marked 12 tracks not for me"],
  ["decision_cleared", "A – Gone", "Moved a track back to review"],
  ["decision_cleared", "batch · 2 tracks", "Moved 2 tracks back to review"],
  ["moved", "A – Gone to Secret Folder", "Moved a track"],
  ["moved", "batch · 5 tracks to Secret Folder", "Moved 5 tracks"],
  ["deleted_track", "A – Gone", "Deleted a track"],
  ["deleted_track", "batch · 6 tracks", "Deleted 6 tracks"],
  ["decision_undone", "A – Gone", "Undid a decision"],
  ["listened", "A – Gone", "Listened to a track"],
  ["downloaded", "A – Gone", "Downloaded a track"],
  ["played_out", "A – Gone", "Played out a track"],
  ["reported", "A – Gone", "Reported a track"],
  ["stems_requested", "A – Gone", "Asked for stems"],
];

async function world() {
  const { q } = await import("../src/lib/db");
  await q.run("INSERT INTO switches (key, on_, updated_at) VALUES ('teams', 1, ?) ON CONFLICT (key) DO UPDATE SET on_ = 1", T);
  const [owner, member, admin, plainAdmin] = [await person("Olive"), await person("Mina"), await person("Ada"), await person("Abe", false)];
  const { setDesk } = await import("../src/lib/auth");
  for (const [who, role] of [[member, "member"], [admin, "admin"], [plainAdmin, "admin"]] as const) {
    await q.run("INSERT INTO account_members (account_id, user_id, role, created_at) VALUES (?, ?, ?, ?)", owner.id, who.id, role, T);
    await inRequest(who.jar, IP, () => setDesk(owner.id));
  }
  const sender = Number((await q.get<{ id: number }>("INSERT INTO senders (user_id, email, name, created_at) VALUES (?, 'sam@send.test', 'Sam', ?) RETURNING id", owner.id, T))!.id);
  const track = Number((await q.get<{ id: number }>(
    "INSERT INTO tracks (user_id, sender_id, token, title, artist, original_name, mime, size, created_at, file_key) VALUES (?, ?, 'tok-lines', 'Here', 'A', 't.wav', 'audio/wav', 1, ?, 'audio/lines.wav') RETURNING id", owner.id, sender, T,
  ))!.id);
  let at = T;
  const save = (action: string, detail: string, actor: number | null, trackId: number | null = null) =>
    q.run("INSERT INTO account_log (user_id, action, detail, track_id, created_at, actor_id) VALUES (?, ?, ?, ?, ?, ?)", owner.id, action, detail, trackId, ++at, actor);
  // Team entries by the holder, by an A&R / Admin, and by the Member reading them.
  for (const [action, detail] of TEAM) for (const actor of [null, admin.id, member.id]) await save(action, detail, actor);
  for (const [action, detail] of OTHER) await save(action, detail, null);
  // The track or the sender is there to name.
  await save("kept", "A – Here", admin.id, track);
  await save("shared", "Shared once with friend@example.test", null, track);
  for (const action of ["reply_held", "reply_approved", "reply_rejected"]) await save(action, "Sam", null);
  return { owner, member, admin, plainAdmin, track };
}
let made: ReturnType<typeof world> | undefined;
const desk = () => (made ??= world());

/** The page's entries, as it hands them to the list. */
async function site(who: Person): Promise<Line[]> {
  const { default: Activity } = await import("../src/app/dashboard/activity/page");
  const { SetLog } = await import("../src/app/dashboard/activity/SetLog");
  const { answer } = await inRequest(who.jar, IP, () => Activity({ searchParams: Promise.resolve({}) }), { dropAfter: true });
  type El = { type?: unknown; props?: { entries?: { what: string; object: string | null; who: string | null }[]; children?: unknown } };
  const find = (n: unknown): El | undefined => {
    if (Array.isArray(n)) return n.map(find).find(Boolean);
    const el = n as El | null;
    if (!el || typeof el !== "object") return undefined;
    return el.type === SetLog ? el : find(el.props?.children);
  };
  const list = find(answer);
  assert.ok(list?.props?.entries, "the page shows the list");
  return list.props.entries.map((e) => ({ what: e.what, detail: e.object, who: e.who }));
}

/** The app's log, every page of it. */
async function app(who: Person, deskId: number): Promise<(Omit<Line, "who"> & { who: Who })[]> {
  const { issueAppSession } = await import("../src/lib/app-auth");
  const { GET } = await import("../src/app/api/v1/activity/route");
  const { accessToken } = await issueAppSession(who.id, "test");
  const out = [];
  for (let offset = 0, more = true; more; offset += 50) {
    const req = new Request(`http://localhost/api/v1/activity?view=mine&offset=${offset}`, { headers: { authorization: `Bearer ${accessToken}`, "x-floortest-desk": String(deskId) } });
    const res = (await inRequest(new Map(), IP, () => GET(req))).answer as Response;
    assert.equal(res.status, 200);
    const page = (await res.json()) as { entries: { what: string; title: string | null; who: Who }[]; more: boolean };
    out.push(...page.entries.map((e) => ({ what: e.what, detail: e.title, who: e.who })));
    more = page.more;
  }
  return out;
}

const NAMED = [["Kept", "A – Here"], ["Changed a share link", null], ["Reply waiting for approval, to", "Sam"], ["Approved a reply to", "Sam"], ["Turned down a reply to", "Sam"]];
/** What a teammate reads, newest first. */
const expected = (invites: boolean) =>
  [
    ...TEAM.filter(([a]) => invites || !INVITES.includes(a)).flatMap(([, , line]) => [[line, null], [line, null], [line, null]]),
    ...OTHER.map(([, , line]) => [line, null]),
    ...NAMED,
  ].reverse();

test("a teammate reads the approved lines, the same on the website and in the app", async () => {
  const w = await desk();
  for (const [who, invites] of [[w.member, false], [w.plainAdmin, false], [w.admin, true]] as const)
    for (const lines of [await site(who), await app(who, w.owner.id)]) {
      assert.deepEqual(lines.map((l) => [l.what, l.detail]), expected(invites), who.name);
      const text = JSON.stringify(lines);
      for (const hidden of ["@example.test", "Secret Folder", "Old Folder", "Lena", "Gone", "invite 4", "share link 9"]) assert.ok(!text.includes(hidden), hidden);
      for (const l of lines) if (!l.detail) assert.doesNotMatch(l.what, /(?::|\b(?:to|on|for))\s*$/, l.what);
    }
});

test("no entry about the team names anyone to a teammate, whoever did it", async () => {
  const w = await desk();
  const lines = new Set(TEAM.map(([, , line]) => line));
  for (const who of [w.member, w.plainAdmin, w.admin]) {
    const onSite = (await site(who)).filter((l) => lines.has(l.what));
    const inApp = (await app(who, w.owner.id)).filter((l) => lines.has(l.what));
    assert.ok(onSite.length >= 18 && onSite.length === inApp.length);
    for (const l of onSite) assert.equal(l.who, null, l.what);
    for (const l of inApp) assert.deepEqual(l.who, { kind: "teammate", name: "" }, l.what);
  }
  // Every other entry still says who.
  const kept = (await site(w.member)).find((l) => l.detail === "A – Here")!;
  assert.equal(kept.who, "Ada");
  assert.equal((await site(w.member)).find((l) => l.what === "Changed reply approval")!.who, "Olive");
  assert.deepEqual((await app(w.admin, w.owner.id)).find((l) => l.detail === "A – Here")!.who, { kind: "you", name: "You" });
});

test("an entry with nobody beside it has no second line on the website", async () => {
  const { SetLog } = await import("../src/app/dashboard/activity/SetLog");
  const shown = (who: string | null, note?: string) => JSON.stringify(SetLog({ entries: [{ key: "a1", at: T, what: "Someone left the team", who, note }], tz: "UTC" }));
  assert.ok(!shown(null).includes("by ") && !shown(null).includes("truncate"));
  assert.ok(shown("Ada").includes("by ") && shown("Ada").includes("Ada"));
  assert.ok(shown("Ada", "to Warm up").includes(" · "));
});

test("the account holder's lines keep their words, their detail and who did it", async () => {
  const w = await desk();
  const { AUDIT_LABELS } = await import("../src/lib/audit");
  const mine = [
    ...TEAM.flatMap(([a, detail]) => ["You", "Ada", "Mina"].map((who) => [AUDIT_LABELS[a], detail, who])),
    ...OTHER.map(([a, detail]) => [AUDIT_LABELS[a], detail, "You"]),
    ["Kept", "A – Here", "Ada"], [AUDIT_LABELS.shared, "Shared once with friend@example.test", "You"],
    ...(["reply_held", "reply_approved", "reply_rejected"] as const).map((a) => [AUDIT_LABELS[a], "Sam", "You"]),
  ].reverse();
  assert.deepEqual((await site(w.owner)).map((l) => [l.what, l.detail, l.who]), mine);
  assert.deepEqual((await app(w.owner, w.owner.id)).map((l) => [l.what, l.detail, l.who.name]), mine);
});

test("the first filter is Team actions on a desk with a team, Your actions on a desk with one person", async () => {
  const w = await desk();
  const { default: Activity } = await import("../src/app/dashboard/activity/page");
  const filters = async (who: Person) => {
    const { answer } = await inRequest(who.jar, IP, () => Activity({ searchParams: Promise.resolve({}) }), { dropAfter: true });
    return [...JSON.stringify(answer).matchAll(/"label":"([^"]+)","href":"\/dashboard\/activity(?:\?f=\w+)?","active"/g)].map((m) => m[1]);
  };
  const rest = ["Everything", "Decisions", "Sent to senders", "Arrivals"];
  for (const who of [w.owner, w.admin, w.member]) assert.deepEqual(await filters(who), ["Team actions", ...rest], who.name);
  assert.deepEqual(await filters(await person("Solo")), ["Your actions", ...rest]);
});

test("the log pages without a gap or a repeat, with and without the entries about invites", async () => {
  const w = await desk();
  const { recentAudit } = await import("../src/lib/audit");
  const invites = INVITES.length * 3;
  const totals: number[] = [];
  for (const runsDesk of [false, true]) {
    const opts = { teammate: true, runsDesk };
    const all = await recentAudit(w.owner.id, 500, opts);
    const paged = [];
    for (let offset = 0; offset < all.length; offset += 7) {
      const page = await recentAudit(w.owner.id, 7, { ...opts, offset });
      assert.equal(page.length, Math.min(7, all.length - offset), "a page is full");
      paged.push(...page);
    }
    assert.deepEqual(paged, all);
    totals.push(all.length);
  }
  assert.equal(totals[1] - totals[0], invites);
});
