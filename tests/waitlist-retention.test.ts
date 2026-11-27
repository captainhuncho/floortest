import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { testDataDir } from "./test-db";
import { inRequest } from "./request-scope";

// Board #169 (owner, 27 Nov: "waitlist retention: delete on account creation, otherwise 12 months after joining";
// "waitlist numbers: 1"). Sign-up deletes that email's waitlist row and keeps only when it joined, when it was invited
// and where it came from on the account; the nightly sweep removes rows older than 12 months, and any row for an email
// that has an account. Only the server reads the three account fields (Safety).
process.env.DATA_DIR = testDataDir("ft-waitlist-retention-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.RESEND_API_KEY;
delete process.env.VERCEL_ENV;

const DAY = 24 * 3_600_000;
let n = 0;
let ipN = 0;
const freshEmail = () => `kept${++n}@example.test`;
const freshIp = () => `198.51.100.${++ipN}`;
const db = async () => (await import("../src/lib/db")).q;

/** Signs up through the app's route, the path every sign-up shares (src/lib/create-account.ts). */
async function signUp(email: string) {
  const q = await db();
  await q.run("INSERT INTO switches (key, on_, updated_at) VALUES ('open_signup', 1, ?) ON CONFLICT (key) DO UPDATE SET on_ = 1", Date.now());
  await q.run("DELETE FROM rate_events WHERE bucket = 'app_code_all'");
  const { POST } = await import("../src/app/api/v1/auth/signup/route");
  const crypto = await import("node:crypto");
  const body = { firstName: "Ada", lastName: "Mensah", email, handle: `deskrow${n}x${ipN}`, password: "Quiet-river-orchid-7!", agree: true, deviceId: crypto.randomBytes(24).toString("base64url") };
  const res = (await inRequest(new Map(), freshIp(), () => POST(new Request("http://localhost/api/v1/auth/signup", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })))).answer as Response;
  assert.equal(res.status, 202, JSON.stringify(await res.clone().json()));
  return (await q.get<{ id: number }>("SELECT id FROM users WHERE email = ?", email))!.id;
}

const history = async (id: number) =>
  (await db()).get<{ waitlist_joined_at: number | null; waitlist_invited_at: number | null; waitlist_source: string }>("SELECT waitlist_joined_at, waitlist_invited_at, waitlist_source FROM users WHERE id = ?", id);

/** The two "Joined the waitlist" counts Admin Metrics adds (src/app/admin/metrics/page.tsx), over one window. */
async function joinedCount(since: number, until: number) {
  const q = await db();
  return (
    (await q.count("SELECT COUNT(*) AS n FROM waitlist WHERE created_at >= ? AND created_at < ?", since, until)) +
    (await q.count("SELECT COUNT(*) AS n FROM users WHERE waitlist_joined_at >= ? AND waitlist_joined_at < ?", since, until))
  );
}

test("sign-up deletes only that email's waitlist row and keeps when it joined, was invited and where it came from", async () => {
  const q = await db();
  const email = freshEmail();
  const other = freshEmail();
  const joined = Date.now() - 10 * DAY;
  const invited = Date.now() - 2 * DAY;
  const longSource = "s".repeat(250);
  await q.run(
    "INSERT INTO waitlist (email, name, role, link, note, handle, source, created_at, invited_at) VALUES (?, 'Ada', 'dj', 'https://x.test', 'hi', 'ada', ?, ?, ?), (?, '', '', '', '', '', 'web', ?, NULL)",
    email, longSource, joined, invited, other, joined,
  );
  const before = await joinedCount(joined - DAY, Date.now());
  const id = await signUp(email);
  assert.equal(await q.get("SELECT 1 FROM waitlist WHERE email = ?", email), undefined, "the row is gone");
  assert.ok(await q.get("SELECT 1 FROM waitlist WHERE email = ?", other), "another email's row is untouched");
  assert.deepEqual(await history(id), { waitlist_joined_at: joined, waitlist_invited_at: invited, waitlist_source: "s".repeat(200) });
  assert.equal(await joinedCount(joined - DAY, Date.now()), before, "Metrics' 'Joined the waitlist' is the same after they sign up");
});

test("a sign-up with no waitlist row leaves the three fields empty", async () => {
  const id = await signUp(freshEmail());
  assert.deepEqual(await history(id), { waitlist_joined_at: null, waitlist_invited_at: null, waitlist_source: "" });
});

test("the nightly sweep removes rows older than 12 months and rows for emails with an account, and keeps the rest", async () => {
  const q = await db();
  const t = Date.now();
  const old = freshEmail();
  const recent = freshEmail();
  const raced = freshEmail();
  await q.run("INSERT INTO waitlist (email, source, created_at) VALUES (?, '', ?), (?, '', ?)", old, t - 366 * DAY, recent, t - 364 * DAY);
  // A row listed just as that email's account was made (the sign-up's delete ran first).
  await q.run("INSERT INTO users (email, password_hash, name, handle, plan, tz, created_at) VALUES (?, 'h', 'R', ?, 'free', 'UTC', ?)", raced, `raced${n}`, t);
  await q.run("INSERT INTO waitlist (email, source, created_at) VALUES (?, '', ?)", raced, t);
  const marker = "f".repeat(64);
  await q.run("INSERT INTO waitlist_declined (email_hash, created_at) VALUES (?, ?)", marker, t - 400 * DAY);
  const { cleanupRecords } = await import("../src/lib/retention");
  await cleanupRecords(t);
  const left = (await q.all<{ email: string }>("SELECT email FROM waitlist WHERE email IN (?, ?, ?)", old, recent, raced)).map((r) => r.email);
  assert.deepEqual(left, [recent], "366 days gone, 364 kept, the raced row gone");
  assert.ok(await q.get("SELECT 1 FROM waitlist_declined WHERE email_hash = ?", marker), "the 'no thanks' marker keeps its own 2-year rule");
});

test("Ops' invite from the waitlist skips an email that already has an account, whatever its case", async () => {
  const q = await db();
  const email = freshEmail();
  await q.run("INSERT INTO users (email, password_hash, name, handle, plan, tz, created_at) VALUES (?, 'h', 'J', ?, 'free', 'UTC', ?)", email.toUpperCase(), `joined${n}`, Date.now());
  const { waitlistEmailHasAccount } = await import("../src/lib/waitlist-account");
  assert.equal(await waitlistEmailHasAccount(email), true);
  assert.equal(await waitlistEmailHasAccount(freshEmail()), false);
  const src = fs.readFileSync("src/app/admin/actions.ts", "utf8");
  const fn = src.slice(src.indexOf("async function sendWaitlistInvite("), src.indexOf("export async function inviteFromWaitlist("));
  assert.ok(fn.indexOf("waitlistEmailHasAccount(w.email)") > 0 && fn.indexOf("waitlistEmailHasAccount(w.email)") < fn.indexOf("addPersonalInvite("), "checked before any invite is made");
});

test("the migration copies what people who already signed up had, and nothing for others", async () => {
  const q = await db();
  const { MIGRATIONS } = await import("../src/lib/db/migrations");
  const m = MIGRATIONS.find((x) => x.id === "0163_users_waitlist_history")!;
  const backfill = m.sql.slice(m.sql.indexOf("update users"));
  const email = freshEmail();
  const id = (await q.get<{ id: number }>("INSERT INTO users (email, password_hash, name, handle, plan, tz, created_at) VALUES (?, 'h', 'B', ?, 'free', 'UTC', ?) RETURNING id", email, `back${n}`, Date.now()))!.id;
  await q.run("INSERT INTO waitlist (email, source, created_at, invited_at) VALUES (?, 'friend', 111, 222)", email);
  const none = await signUp(freshEmail());
  await q.run(backfill);
  assert.deepEqual(await history(id), { waitlist_joined_at: 111, waitlist_invited_at: 222, waitlist_source: "friend" });
  assert.deepEqual(await history(none), { waitlist_joined_at: null, waitlist_invited_at: null, waitlist_source: "" });
});

test("on deploy the copy runs, then the sweep: the account keeps the history and no waitlist row is left, mixed case too", async () => {
  const q = await db();
  const { MIGRATIONS } = await import("../src/lib/db/migrations");
  const backfill = MIGRATIONS.find((x) => x.id === "0163_users_waitlist_history")!.sql;
  const email = freshEmail();
  const joined = Date.now() - 30 * DAY; // milliseconds, as addToWaitlist writes
  const id = (await q.get<{ id: number }>("INSERT INTO users (email, password_hash, name, handle, plan, tz, created_at) VALUES (?, 'h', 'O', ?, 'free', 'UTC', ?) RETURNING id", email, `order${n}`, Date.now()))!.id;
  await q.run("INSERT INTO waitlist (email, source, created_at) VALUES (?, 'web', ?)", email.toUpperCase(), joined);
  await q.run(backfill.slice(backfill.indexOf("update users")));
  const { cleanupRecords } = await import("../src/lib/retention");
  await cleanupRecords(Date.now());
  assert.deepEqual(await history(id), { waitlist_joined_at: joined, waitlist_invited_at: null, waitlist_source: "web" });
  assert.equal(await q.get("SELECT 1 FROM waitlist WHERE lower(email) = ?", email), undefined);
});

test("a signed-in person can't read the three fields, even their own (only the server can)", async () => {
  const { q, asPerson } = await import("../src/lib/db");
  const id = await signUp(freshEmail());
  for (const col of ["waitlist_joined_at", "waitlist_invited_at", "waitlist_source"])
    await assert.rejects(asPerson(id, () => q.get(`SELECT ${col} FROM users WHERE id = ?`, id)), /permission denied/i, col);
  assert.ok(await asPerson(id, () => q.get("SELECT id FROM users WHERE id = ?", id)), "the granted columns still read");
});

test("the person's data export carries the three fields", async () => {
  const q = await db();
  const email = freshEmail();
  await q.run("INSERT INTO waitlist (email, source, created_at) VALUES (?, 'app', ?)", email, Date.now() - DAY);
  await signUp(email);
  const { dataFor } = await import("../src/lib/privacy");
  const acc = (await dataFor(email)).account as Record<string, unknown>;
  assert.equal(acc.waitlist_source, "app");
  assert.ok(typeof acc.waitlist_joined_at === "number" || typeof acc.waitlist_joined_at === "string");
  assert.ok("waitlist_invited_at" in acc);
});

test("Growth and Metrics read the account fields for people who signed up, not waitlist rows by email", () => {
  const growth = fs.readFileSync("src/app/admin/growth/page.tsx", "utf8");
  const metrics = fs.readFileSync("src/app/admin/metrics/page.tsx", "utf8");
  assert.doesNotMatch(growth, /FROM waitlist w WHERE w\.invited_at IS NOT NULL AND lower\(w\.email\)/);
  assert.match(growth, /u\.waitlist_invited_at IS NOT NULL\) AS invited/);
  assert.match(growth, /FROM users WHERE waitlist_joined_at >= \?\) AS waitlist/);
  assert.match(growth, /FROM users WHERE waitlist_invited_at >= \?\) AS invited/);
  assert.match(metrics, /FROM users WHERE waitlist_joined_at >= \? AND waitlist_joined_at < \?/);
  assert.match(metrics, /SELECT waitlist_source FROM users WHERE waitlist_source <> '' AND waitlist_joined_at >= \?/);
});
