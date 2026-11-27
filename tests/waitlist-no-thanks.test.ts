import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { testDataDir } from "./test-db";
import { inRequest } from "./request-scope";

// Board #176 (Safety): anyone can put any address on the waitlist, so the invite it gets says so and carries a "no
// thanks" link. Pressing it (a POST) takes the address off, revokes an unused invite and keeps the address off the
// waitlist; it never touches an account, a used invite or any other email. Every link gets the same answer.
process.env.DATA_DIR = testDataDir("ft-waitlist-no-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.RESEND_API_KEY;
delete process.env.VERCEL_ENV;

const DAY = 24 * 3_600_000;
let n = 0;
let ipN = 0;
const freshEmail = () => `listed${++n}@example.test`;
const freshIp = () => `203.0.113.${++ipN}`;

const db = async () => (await import("../src/lib/db")).q;
const lib = () => import("../src/lib/waitlist-no-thanks");

/** A waitlist entry plus the personal invite Ops sends it; returns the invite and its "no thanks" token. */
async function listedAndInvited(email = freshEmail()) {
  const { addToWaitlist } = await import("../src/lib/waitlist");
  const { addPersonalInvite } = await import("../src/lib/invites");
  await addToWaitlist({ email, source: "test" });
  const inv = await addPersonalInvite(email, "From the waitlist");
  return { email, inv, token: (await lib()).noThanksToken(inv.id, email) };
}

const onList = async (email: string) => !!(await (await db()).get("SELECT 1 FROM waitlist WHERE email = ?", email));
const invite = async (id: string) => (await db()).get<{ revoked_at: number | null; used_at: number | null }>("SELECT revoked_at, used_at FROM invites WHERE code = ?", id);
const press = async (token: string, ip = freshIp()) => {
  const { noThanks } = await import("../src/app/waitlist/no-thanks/actions");
  return (await inRequest(new Map(), ip, () => noThanks(token))).answer as boolean;
};

test("the waitlist invite is its own template; the personal Ops invite is unchanged", async () => {
  const { EMAILS, WAITLIST_INVITE_WHY } = await import("../src/lib/email-copy");
  assert.ok(EMAILS.waitlist_invite.body.includes(WAITLIST_INVITE_WHY));
  assert.ok(EMAILS.waitlist_invite.body.includes("{no_thanks_url}"));
  assert.ok(!EMAILS.invite.body.includes("no_thanks_url"), "personal invites carry no waitlist link");
  assert.ok(!EMAILS.invite.body.includes(WAITLIST_INVITE_WHY));
});

test("the email carries the link, hides it and the code in the stored copy, and never puts the address in the link", async () => {
  const { email, inv } = await listedAndInvited();
  const m = await (await lib()).waitlistInviteMail(inv.code, inv.id, email);
  const url = m.secrets[1];
  assert.match(url, /\/waitlist\/no-thanks\?t=[A-Za-z0-9_.-]+$/);
  assert.ok(m.body.includes(url));
  assert.deepEqual(m.secrets, [inv.code, url]);
  assert.ok(!url.includes(encodeURIComponent(email)) && !url.includes(email.split("@")[0]), "the email isn't in the link");
  assert.ok(!Buffer.from(url.split("t=")[1].split(".")[0], "base64url").toString().includes(email.split("@")[0]), "nor inside the token");
});

test("a saved edit that drops the first line and the link still gets both put back", async () => {
  const q = await db();
  const { emailKey, WAITLIST_INVITE_WHY } = await import("../src/lib/email-copy");
  const edited = JSON.stringify({ subject: "Come in", body: "Hi,\n\nClaim your link: {signup_url}\n\n— FloorTest" });
  await q.run("INSERT INTO site_content (page, draft, published, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT (page) DO UPDATE SET published = excluded.published", emailKey("waitlist_invite"), edited, edited, Date.now());
  try {
    const { email, inv } = await listedAndInvited();
    const m = await (await lib()).waitlistInviteMail(inv.code, inv.id, email);
    assert.ok(m.body.startsWith(WAITLIST_INVITE_WHY));
    assert.ok(m.body.includes(`Take this address off the waitlist: ${m.secrets[1]}`));
  } finally {
    await q.run("DELETE FROM site_content WHERE page = ?", emailKey("waitlist_invite"));
  }
});

test("a good token reads; tampered, other-purpose, injection-style and overlong ones don't", async () => {
  const { noThanksToken, readNoThanksToken } = await lib();
  const good = noThanksToken("abc_DEF-123", "x@example.test");
  assert.equal(readNoThanksToken(good)?.inviteId, "abc_DEF-123");
  const [p, mac] = good.split(".");
  const flip = (s: string) => (s[0] === "A" ? "B" : "A") + s.slice(1);
  assert.equal(readNoThanksToken(`${p}.${flip(mac)}`), null, "changed signature");
  assert.equal(readNoThanksToken(`${flip(p)}.${mac}`), null, "changed fields");
  assert.equal(readNoThanksToken(`${p}.${mac}.x`), null, "extra part");
  assert.equal(readNoThanksToken("' OR 1=1 --"), null);
  assert.equal(readNoThanksToken(`${Buffer.from("x' OR '1'='1.0123456789abcdef.1").toString("base64url")}.${mac}`), null);
  assert.equal(readNoThanksToken(`${good}${"A".repeat(200)}`), null, "overlong");
  assert.equal(readNoThanksToken(undefined), null);
  const { unsubToken } = await import("../src/lib/unsubscribe");
  assert.equal(readNoThanksToken(unsubToken(1, "product", "x@example.test")), null, "another email's token");
});

test("a link works for 90 days, not after and not from the future", async () => {
  const { noThanksToken, readNoThanksToken } = await lib();
  const at = Date.now();
  assert.ok(readNoThanksToken(noThanksToken("i1", "a@example.test", at - 89 * DAY), at));
  assert.equal(readNoThanksToken(noThanksToken("i1", "a@example.test", at - 90 * DAY), at), null);
  assert.equal(readNoThanksToken(noThanksToken("i1", "a@example.test", at + 60_000), at), null);
});

test("opening the page changes nothing; it's kept out of search and referrers", async () => {
  const { email, token } = await listedAndInvited();
  const page = await import("../src/app/waitlist/no-thanks/page");
  await page.default({ searchParams: Promise.resolve({ t: token }) });
  assert.ok(await onList(email), "a GET (mail scanner) doesn't act");
  assert.deepEqual(page.metadata.robots, { index: false, follow: false });
  assert.equal(page.metadata.referrer, "no-referrer");
  assert.equal(page.dynamic, "force-dynamic");
});

test("pressing it takes the address off, revokes the invite, keeps it off the list, and logs only the invite id", async () => {
  const { email, inv, token } = await listedAndInvited();
  assert.equal(await press(token), true);
  assert.equal(await onList(email), false);
  assert.ok((await invite(inv.id))!.revoked_at, "the unused invite stops working");
  assert.equal(await (await lib()).waitlistDeclined(email), true);
  const log = await (await db()).all<{ admin_id: number | null; target: string; detail: string }>("SELECT admin_id, target, detail FROM admin_log WHERE action = 'waitlist no thanks' AND target = ?", inv.id);
  assert.deepEqual(log, [{ admin_id: null, target: inv.id, detail: "" }]);

  // Listed again from the website or the app: the same quiet answer, nothing stored.
  const { addToWaitlist } = await import("../src/lib/waitlist");
  await addToWaitlist({ email: email.toUpperCase(), source: "app" });
  assert.equal(await onList(email), false);
  const stored = await (await db()).all<{ email_hash: string }>("SELECT email_hash FROM waitlist_declined");
  assert.ok(stored.every((r) => /^[0-9a-f]{64}$/.test(r.email_hash)), "the marker holds a hash, never the address");
});

test("used, unknown, other-email and garbage links all get the same answer and change nothing", async () => {
  const q = await db();
  // A used invite stays as it was (the account it made is the person's).
  const used = await listedAndInvited();
  await q.run("UPDATE invites SET used_at = ? WHERE code = ?", Date.now(), used.inv.id);
  assert.equal(await press(used.token), true);
  assert.equal((await invite(used.inv.id))!.revoked_at, null, "a used invite is never touched");

  // Pressed twice: same answer.
  const twice = await listedAndInvited();
  assert.equal(await press(twice.token), true);
  assert.equal(await press(twice.token), true);
  const marks = await q.all("SELECT email_hash FROM waitlist_declined WHERE email_hash = ?", (await lib()).declinedHash(twice.email));
  assert.equal(marks.length, 1, "a second press stores nothing extra");
  assert.equal((await q.all("SELECT target FROM admin_log WHERE action = 'waitlist no thanks' AND target = ?", twice.inv.id)).length, 2, "each press is logged");

  // A token made for a different address doesn't act on this invite.
  const other = await listedAndInvited();
  const wrong = (await lib()).noThanksToken(other.inv.id, "someone-else@example.test");
  assert.equal(await press(wrong), true);
  assert.equal(await onList(other.email), true);
  assert.equal((await invite(other.inv.id))!.revoked_at, null);

  assert.equal(await press("not-a-token"), true);
  assert.equal(await press((await lib()).noThanksToken("no-such-invite", other.email)), true);
  assert.equal(await onList(other.email), true);
});

test("too many presses from one network get 'too many tries' and do nothing", async () => {
  const ip = freshIp();
  for (let i = 0; i < 20; i++) assert.equal(await press("nope", ip), true);
  const late = await listedAndInvited();
  assert.equal(await press(late.token, ip), false);
  assert.equal(await onList(late.email), true);
});

test("account and other emails still reach a declined address: only the waitlist reads the marker", async () => {
  const { email, token } = await listedAndInvited();
  await press(token);
  assert.equal(await (await db()).get("SELECT 1 FROM email_suppressions WHERE email = ?", email), undefined, "not a mail suppression");
  const readers: string[] = [];
  const walk = (dir: string) => {
    for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, f.name);
      if (f.isDirectory()) walk(p);
      else if (/\.(ts|tsx)$/.test(f.name) && /waitlist_declined|waitlistDeclined/.test(fs.readFileSync(p, "utf8"))) readers.push(path.relative(process.cwd(), p));
    }
  };
  walk(path.join(process.cwd(), "src"));
  // create-account and retention only delete markers; nothing but the waitlist reads one to decide anything.
  assert.deepEqual(readers.sort(), ["src/lib/create-account.ts", "src/lib/db/migrations.ts", "src/lib/retention.ts", "src/lib/waitlist-no-thanks.ts", "src/lib/waitlist.ts"]);
  for (const f of ["src/lib/create-account.ts", "src/lib/retention.ts"]) assert.doesNotMatch(fs.readFileSync(f, "utf8"), /SELECT[^"]*waitlist_declined|waitlistDeclined/, `${f} never reads the marker`);
});

test("the marker goes when that email creates an account (owner: \"Delete or 2 years\")", async () => {
  const q = await db();
  const { email, token } = await listedAndInvited();
  await press(token);
  const { declinedHash } = await lib();
  const mark = async () => (await q.all("SELECT email_hash FROM waitlist_declined WHERE email_hash = ?", declinedHash(email))).length;
  assert.equal(await mark(), 1);
  await q.run("INSERT INTO switches (key, on_, updated_at) VALUES ('open_signup', 1, ?) ON CONFLICT (key) DO UPDATE SET on_ = 1", Date.now());
  await q.run("DELETE FROM rate_events WHERE bucket = 'app_code_all'");
  const { POST } = await import("../src/app/api/v1/auth/signup/route");
  const crypto = await import("node:crypto");
  const body = { firstName: "Ada", lastName: "Mensah", email, handle: `deskrow${n}`, password: "Quiet-river-orchid-7!", agree: true, deviceId: crypto.randomBytes(24).toString("base64url") };
  const res = (await inRequest(new Map(), freshIp(), () => POST(new Request("http://localhost/api/v1/auth/signup", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })))).answer as Response;
  assert.equal(res.status, 202, JSON.stringify(await res.clone().json()));
  assert.ok(await q.get("SELECT id FROM users WHERE email = ?", email), "account made");
  assert.equal(await mark(), 0, "deleted in the sign-up transaction");
});

test("the nightly sweep removes a marker older than 2 years and keeps a newer one", async () => {
  const q = await db();
  const { declinedHash } = await lib();
  const old = declinedHash(freshEmail());
  const recent = declinedHash(freshEmail());
  const t = Date.now();
  await q.run("INSERT INTO waitlist_declined (email_hash, created_at) VALUES (?, ?), (?, ?)", old, t - 2 * 365 * DAY - DAY, recent, t - 2 * 365 * DAY + DAY);
  const { cleanupRecords } = await import("../src/lib/retention");
  await cleanupRecords(t);
  const left = (await q.all<{ email_hash: string }>("SELECT email_hash FROM waitlist_declined WHERE email_hash IN (?, ?)", old, recent)).map((r) => r.email_hash);
  assert.deepEqual(left, [recent]);
});
