import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { agreeTerms } from "./agree-terms";
import { testDataDir } from "./test-db";
import { form, inRequest } from "./request-scope";

// Two rules for an email address (src/lib/email-normal.ts): newEmail for one saved or written to for the first time,
// knownEmail for finding one that's already there.
process.env.DATA_DIR = testDataDir("ft-new-email-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.RESEND_API_KEY;
delete process.env.S3_BUCKET;
delete process.env.TURNSTILE_SITE_KEY;
delete process.env.TURNSTILE_SECRET_KEY;
delete process.env.VERCEL_ENV;
process.env.ADMIN_EMAILS = "newemail-super@example.test";

/** [what it is, the address as typed] */
const BAD: [string, string][] = [
  ["a null character", "ba\u0000d@example.test"],
  ["a line break inside", "bad@example.test\nbcc@example.test"],
  ["a carriage return inside", "ba\rd@example.test"],
  ["a zero-width space", "ba\u200Bd@example.test"],
  ["a zero-width space in front", "\u200Bbad@example.test"],
  ["a byte order mark at the end", "bad@example.test\uFEFF"],
  ["a soft hyphen", "ba\u00ADd@example.test"],
  ["a right-to-left override", "ba\u202Ed@example.test"],
  ["a direction mark", "bad@example.test\u200E"],
  ["a joiner", "ba\u200Dd@example.test"],
  ["a non-joiner", "ba\u200Cd@example.test"],
  ["a filler that draws nothing", "ba\u3164d@example.test"],
  ["half an emoji", "ba\uD83Dd@example.test"],
  ["the mark a form puts in its place", "ba\uFFFDd@example.test"],
  ...[..."<>()[],;:\"\\"].map((c): [string, string] => [`a ${c}`, `ba${c}d@example.test`]),
  ["a full-width less-than", "ba\uFF1Cd@example.test"],
  ["a full-width comma", "ba\uFF0Cd@example.test"],
  ["a full-width @ making two", "bad\uFF20x@example.test"],
  ["a name around it", "Ada <bad@example.test>"],
  ["more than 200 characters", `${"b".repeat(200)}@example.test`],
  ["no dot", "bad@example"],
];

let n = 0;
let ipN = 0;
const freshIp = () => `198.51.${100 + Math.floor(++ipN / 250)}.${ipN % 250}`;
const db = async () => (await import("../src/lib/db")).q;
const on = async (key: string) =>
  (await db()).run("INSERT INTO switches (key, on_, updated_at) VALUES (?, 1, ?) ON CONFLICT (key) DO UPDATE SET on_ = 1", key, Date.now());
async function user(email = `person${++n}@example.test`, hash = "h") {
  const q = await db();
  const t = Date.now();
  const handle = `newemail${++n}`;
  const id = Number((await q.get<{ id: number }>(
    "INSERT INTO users (email, password_hash, name, handle, plan, kind, tz, created_at, email_verified_at, totp_enabled_at) VALUES (?, ?, ?, ?, 'team', 'dj', 'UTC', ?, ?, NULL) RETURNING id",
    email, hash, `Person ${n}`, handle, t, t,
  ))!.id);
  return { id, email, handle };
}
async function shareLink(owner: number) {
  const q = await db();
  const col = (await q.get<{ id: number }>("INSERT INTO collections (user_id, name, created_at) VALUES (?, 'Promo', ?) RETURNING id", owner, Date.now()))!.id;
  const { createLink } = await import("../src/lib/share-links");
  await createLink({ id: owner, actor_id: owner }, col, { permission: "listen", days: null, requests: true });
  return (await q.get<Record<string, unknown> & { id: number }>("SELECT * FROM collection_links WHERE collection_id = ?", col))!;
}
const post = async (mod: { POST: (r: Request) => Promise<Response> }, body: object) => {
  const res = (await inRequest(new Map(), freshIp(), () =>
    mod.POST(new Request("http://localhost/x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })),
  )).answer as Response;
  return { status: res.status, json: await res.json() };
};

test("newEmail: a plain address is normalised, with the spaces and line ends of a paste dropped; anything else is refused", async () => {
  const { newEmail } = await import("../src/lib/email-normal");
  assert.equal(newEmail("  Ada.Mensah+floor@Example.TEST \r\n"), "ada.mensah+floor@example.test");
  assert.equal(newEmail("\uFF2A\uFF4F\uFF45@Example.test."), "joe@example.test", "full-width letters fold to plain ones");
  assert.equal(newEmail("zo\u00EB@m\u00FCsic.example"), "zo\u00EB@m\u00FCsic.example", "accents are fine");
  assert.equal(newEmail(`${"b".repeat(187)}@example.test`)?.length, 200, "200 is the longest");
  for (const [what, bad] of BAD) assert.equal(newEmail(bad), null, what);
  for (const other of ["", "   ", null, undefined, 5, {}, ["a@b.io"]]) assert.equal(newEmail(other), null);
});

test("knownEmail: what was saved before is still found; a null character is an invalid address", async () => {
  const { knownEmail, normalEmail } = await import("../src/lib/email-normal");
  for (const old of ["a<b@example.test", "\"a,b\"@example.test", "a\u200Bb@example.test", "a:b@example.test"]) assert.equal(knownEmail(old), old);
  assert.equal(knownEmail(" KATE@X.io. "), normalEmail(" KATE@X.io. "));
  assert.equal(knownEmail(`${"b".repeat(300)}@x.io`), null, "cut to 200 as before, so no address is left");
  for (const bad of ["a\u0000b@example.test", "ab@example.test\u0000", "nope", "", null, undefined, 5]) assert.equal(knownEmail(bad), null);
});

test("every place that takes a new address refuses a bad one, saving and sending nothing", async () => {
  const q = await db();
  for (const s of ["open_signup", "sharing", "teams"]) await on(s);
  const owner = await user();
  const link = await shareLink(owner.id);
  const jar = new Map<string, string>();

  const { joinNewsletter } = await import("../src/app/newsletter/actions");
  const { joinWaitlist } = await import("../src/app/waitlist/actions");
  const { askReopenAlert } = await import("../src/app/[handle]/reopen-actions");
  const { signup } = await import("../src/app/(auth)/actions");
  const { createAccount } = await import("../src/lib/create-account");
  const { requestEmailChange } = await import("../src/lib/accounts");
  const { inviteToTeam } = await import("../src/lib/account-members");
  const { requestAccess } = await import("../src/lib/share-links");
  const { readSubmission } = await import("../src/lib/submission");
  const appSignup = await import("../src/app/api/v1/auth/signup/route");
  const appWaitlist = await import("../src/app/api/v1/waitlist/route");
  const senderCode = await import("../src/app/api/sender-code/route");

  const details = (k: number) => ({ handle: `bademail${k}`, password: "a-long-test-pass-9431" });
  const desk = { id: owner.id, role: "owner" as const, actor_id: owner.id, email: owner.email, totp_enabled_at: 1 };
  const track = { name: "S", title: "T", artist: "A", genre: "House", fileName: "t.wav", size: 1000, release_status: "unsigned", mix_status: "mastered", ai_use: "none", sender_instagram: "@s" };
  const error = (o: { answer?: unknown }) => (o.answer as { error?: string } | undefined)?.error;

  const tables = ["users", "waitlist", "reopen_alerts", "account_invites", "link_requests", "sender_codes", "outbox"];
  const counts = async () => Promise.all(tables.map((t) => q.count(`SELECT COUNT(*) AS n FROM ${t}`)));
  const before = await counts();

  for (const [what, email] of BAD) {
    const k = ++n;
    const d = details(k);
    assert.equal(error(await inRequest(jar, freshIp(), () => joinNewsletter(undefined, form({ email })))), "Enter a valid email.", `newsletter: ${what}`);
    assert.equal(error(await inRequest(jar, freshIp(), () => joinWaitlist(undefined, form({ email })))), "Enter a valid email.", `waitlist: ${what}`);
    assert.equal(error(await inRequest(jar, freshIp(), () => askReopenAlert(undefined as never, form({ email, handle: owner.handle })))), "Enter a valid email.", `reopen alert: ${what}`);
    assert.equal(
      error(await inRequest(new Map(), freshIp(), () => signup(undefined as never, form({ first_name: "A", last_name: "B", email, handle: d.handle, password: d.password, agree: "on" })))),
      "Enter a valid email.",
      `website sign-up: ${what}`,
    );
    assert.equal(
      error(await inRequest(new Map(), freshIp(), () => createAccount(form({ agree: "on" }), { email, firstName: "A", lastName: "B", handle: d.handle, name: "AB", passwordHash: "h", verified: true }, { googleEmail: true }))),
      "Enter a valid email.",
      `a new account from Google: ${what}`,
    );
    const app = await post(appSignup, { firstName: "A", lastName: "B", email, ...d, agree: true, deviceId: "d".repeat(32) });
    assert.deepEqual([app.status, app.json.error], [400, "Enter a valid email."], `app sign-up: ${what}`);
    const wait = await post(appWaitlist, { email });
    assert.deepEqual([wait.status, wait.json.error], [400, "Enter a valid email."], `app waitlist: ${what}`);
    const code = await post(senderCode, { action: "send", email });
    assert.deepEqual([code.status, code.json.error], [400, "Enter a valid email."], `sender code: ${what}`);
    assert.equal(await requestEmailChange(owner.id, email, "user"), "Enter a valid email address.", `email change: ${what}`);
    await assert.rejects(inviteToTeam(desk, email, "member"), /^Error: Enter a valid email\.$/, `team invite: ${what}`);
    await assert.rejects(
      requestAccess(link as never, { email, userId: null, name: "N", note: "", ip: freshIp() }),
      (e: Error) => e.message === "Enter a valid email.",
      `asking to join a share link: ${what}`,
    );
    const sent = await readSubmission({ ...track, email }, { id: 1, kind: "dj", plan: "pro", email_verified_at: 1 } as never, null);
    assert.ok("error" in sent && sent.error.startsWith("Enter a valid email"), `a send: ${what}`);
  }
  assert.deepEqual(await counts(), before, `nothing saved or sent (${tables.join(", ")})`);
  assert.equal(await q.get("SELECT 1 FROM users WHERE pending_email IS NOT NULL"), undefined, "no email change was started");
});

test("adding people to a share link: a bad address is reported and never added", async () => {
  const q = await db();
  await on("sharing");
  const owner = await user();
  const link = await shareLink(owner.id);
  const { addRecipients } = await import("../src/lib/share-links");
  // Spaces, commas and semicolons separate people, so addresses with those inside are covered as two broken halves.
  for (const [what, email] of BAD.filter(([, e]) => !/[\s,;]/.test(e.normalize("NFKC")))) {
    const r = await addRecipients({ id: owner.id, actor_id: owner.id }, link.id, email, "listen");
    assert.equal(r.added, 0, what);
    assert.equal(r.problems.length, 1, what);
  }
  assert.equal(await q.count("SELECT COUNT(*) AS n FROM link_recipients WHERE link_id = ?", link.id), 0);
  const ok = await addRecipients({ id: owner.id, actor_id: owner.id }, link.id, "Ama@Label.example, kofi@label.example", "listen");
  assert.deepEqual([ok.added, ok.problems], [2, []]);
  assert.ok(await q.get("SELECT 1 FROM link_recipients WHERE link_id = ? AND value = 'ama@label.example'", link.id));
});

test("an odd address saved before the check can still sign in, get a code, reset, check a share link's code and be erased", async () => {
  const q = await db();
  await on("sharing");
  const { hashPassword } = await import("../src/lib/auth");
  const odd = await user("o<d,d@example.test", await hashPassword("a-long-test-pass-9431"));
  await agreeTerms(odd.id);
  const login = await post(await import("../src/app/api/v1/auth/login/route"), { email: " O<d,d@Example.test ", password: "a-long-test-pass-9431" });
  assert.equal(login.status, 200);
  assert.ok(login.json.accessToken);

  const until = async (sql: string, ...args: unknown[]) => {
    for (let i = 0; i < 100; i++) {
      if (await q.get(sql, ...(args as never[]))) return true;
      await new Promise((r) => setTimeout(r, 20));
    }
    return false;
  };
  const asked = await post(await import("../src/app/api/v1/auth/code/route"), { email: odd.email, deviceId: "e".repeat(32) });
  assert.equal(asked.status, 200);
  assert.ok(await until("SELECT 1 FROM sign_in_codes WHERE user_id = ?", odd.id), "a sign-in code was made");

  const { requestPasswordReset } = await import("../src/app/(auth)/actions");
  assert.deepEqual((await inRequest(new Map(), freshIp(), () => requestPasswordReset(undefined as never, form({ email: odd.email })))).answer, { ok: true });
  assert.ok(await until("SELECT 1 FROM password_resets WHERE user_id = ?", odd.id), "a reset link was made");

  const owner = await user();
  const link = await shareLink(owner.id);
  const { checkLinkCode } = await import("../src/lib/share-links");
  await q.run("INSERT INTO link_codes (link_id, email, code_hash, expires_at, attempts, created_at) VALUES (?, ?, 'x', ?, 0, ?)", link.id, odd.email, Date.now() + 600_000, Date.now());
  await assert.rejects(checkLinkCode(link as never, odd.email, "000000"), /That code isn't right/, "a code sent before is still found");

  // A sender who sent with an odd address before: a resend and a check still find their code.
  const senderCode = await import("../src/app/api/sender-code/route");
  await q.run("INSERT INTO sender_codes (email, code_hash, expires_at, attempts, created_at) VALUES ('s:old@example.test', 'x', ?, 0, ?)", Date.now() + 600_000, Date.now());
  assert.equal((await post(senderCode, { action: "resend", email: "s:old@example.test" })).status, 200);
  assert.match((await post(senderCode, { action: "check", email: "s:old@example.test", code: "000000" })).json.error ?? "ok", /isn't right|ok/);

  const { eraseSender } = await import("../src/lib/privacy");
  await q.run("INSERT INTO senders (user_id, email, name, created_at) VALUES (?, 's:old@example.test', 'S', ?)", owner.id, Date.now());
  const { knownEmail } = await import("../src/lib/email-normal");
  await eraseSender(knownEmail("S:old@example.test")!);
  assert.equal(await q.get("SELECT 1 FROM senders WHERE email = 's:old@example.test'"), undefined, "erased");
});

test("a code for a share link goes only to a plain address, with one answer whether or not the address is on the list", async () => {
  const q = await db();
  await on("sharing");
  const { createLink } = await import("../src/lib/share-links");
  const { sendCode } = await import("../src/app/c/[token]/actions");
  const owner = await user();
  const col = (await q.get<{ id: number }>("INSERT INTO collections (user_id, name, created_at) VALUES (?, 'Promo', ?) RETURNING id", owner.id, Date.now()))!.id;
  const { link, url } = await createLink({ id: owner.id, actor_id: owner.id }, col, { permission: "listen", days: null, requests: true });
  const secret = url.split("/").at(-1)!;
  const ask = async (email: string) => (await inRequest(new Map(), freshIp(), () => sendCode(secret, undefined as never, form({ email })))).answer as { step: string; error?: string };
  const { normalEmail } = await import("../src/lib/email-normal");
  const add = (value: string) => q.run("INSERT INTO link_recipients (link_id, kind, value, permission, added_by, added_at) VALUES (?, 'email', ?, 'listen', ?, ?)", link.id, value, owner.id, Date.now());
  // Saved on the list before addresses were checked.
  await add("on<list@example.test");
  const left = async () =>
    Promise.all([
      q.count("SELECT COUNT(*) AS n FROM link_codes WHERE link_id = ?", link.id),
      q.count("SELECT COUNT(*) AS n FROM link_events WHERE link_id = ?", link.id),
      q.count("SELECT COUNT(*) AS n FROM rate_events WHERE bucket LIKE 'link_code%'"),
      q.count("SELECT COUNT(*) AS n FROM outbox"),
    ]);
  const before = await left();
  for (const [what, email] of [["on the list", "on<list@example.test"], ["a name around it", "x<bad@example.test>"], ["two in a row", "x,bad@example.test"], ...BAD]) {
    const r = await ask(email);
    assert.deepEqual([r.step, r.error], ["email", "Enter a valid email."], what);
  }
  assert.deepEqual(await left(), before, "nothing sent, counted or noted");

  await add("ama@example.test");
  for (const email of [" Ama@Example.test ", "new@example.test"]) {
    const r = await ask(email);
    assert.deepEqual([r.step, r.error], ["code", undefined], email);
    assert.ok(await q.get("SELECT 1 FROM link_codes WHERE link_id = ? AND email = ?", link.id, normalEmail(email)), email);
  }
});

test("the contact form saves the normalised address, and refuses one that isn't plain", async () => {
  const q = await db();
  const { sendContact } = await import("../src/app/contact/actions");
  const write = async (email: string) =>
    (await inRequest(new Map(), freshIp(), () => sendContact(undefined, form({ name: "Ada", email, topic: "General", message: "Hi" })))).answer as { ok?: boolean; error?: string };
  const before = await q.count("SELECT COUNT(*) AS n FROM contact_messages");
  for (const [what, email] of BAD) assert.equal((await write(email)).error, "Enter a valid email so we can reply.", what);
  assert.equal(await q.count("SELECT COUNT(*) AS n FROM contact_messages"), before);
  assert.equal((await write(" \uFF21da@Example.test ")).ok, true);
  assert.equal((await q.get<{ email: string }>("SELECT email FROM contact_messages ORDER BY id DESC LIMIT 1"))!.email, "ada@example.test");
});

test("app sign-in: a body that can't be read is refused before it counts as a wrong password", async () => {
  const q = await db();
  const { POST } = await import("../src/app/api/v1/auth/login/route");
  const { unusable, withBody } = await import("./unreadable-body");
  const before = await q.all("SELECT id FROM rate_events ORDER BY id");
  for (const [what, body, status] of unusable())
    assert.equal(((await inRequest(new Map(), freshIp(), () => POST(withBody("http://localhost/api/v1/auth/login", "POST", "", body)))).answer as Response).status, status, what);
  assert.deepEqual(await q.all("SELECT id FROM rate_events ORDER BY id"), before, "nothing counted");
  assert.equal((await post({ POST }, { email: "nobody-here@example.test", password: "wrong" })).status, 401, "a whole one still answers as before");
});

test("a null character in an address being looked up answers like any invalid address, with nothing counted", async () => {
  const q = await db();
  await on("sharing");
  const owner = await user();
  const link = await shareLink(owner.id);
  const before = await q.count("SELECT COUNT(*) AS n FROM rate_events WHERE bucket NOT LIKE '%ip%'");
  const nul = "a\u0000b@example.test";
  const same = async (what: string, go: (email: string) => Promise<unknown>) => assert.deepEqual(await go(nul), await go("not-an-address"), what);
  const { requestLoginCode, requestPasswordReset } = await import("../src/app/(auth)/actions");
  const { requestSenderLink } = await import("../src/app/sent/actions");
  const { checkLinkCode, sendLinkCode } = await import("../src/lib/share-links");
  const refusal = (p: Promise<unknown>) => p.then(() => "ok", (e: Error) => e.message);
  await same("sign-in code", async (email) => (await inRequest(new Map(), freshIp(), () => requestLoginCode(undefined as never, form({ email })))).answer);
  await same("password reset", async (email) => (await inRequest(new Map(), freshIp(), () => requestPasswordReset(undefined as never, form({ email })))).answer);
  await same("sent page", async (email) => (await inRequest(new Map(), freshIp(), () => requestSenderLink(undefined, form({ email })))).answer);
  await same("share link code", (email) => refusal(sendLinkCode(link, email, freshIp(), async () => {})));
  await same("share link code check", (email) => refusal(checkLinkCode(link, email, "123456")));
  for (const route of ["code", "code/verify", "verify", "invite/check"]) {
    const mod = await import(`../src/app/api/v1/auth/${route}/route`);
    await same(`app ${route}`, (email) => post(mod, { email, deviceId: "f".repeat(32), code: "123456", pass: "p", invite: "x" }));
  }
  const senderCode = await import("../src/app/api/sender-code/route");
  for (const action of ["resend", "check"]) await same(`sender code ${action}`, (email) => post(senderCode, { action, email, code: "123456" }));
  const after = await q.all<{ bucket: string; key: string }>("SELECT bucket, key FROM rate_events WHERE bucket NOT LIKE '%ip%' ORDER BY id OFFSET ?", before);
  assert.deepEqual(after.filter((r) => r.key !== ""), [], "no limit is kept under a raw address");
});

test("a bad address answers the same whether or not it has an account", async () => {
  await on("open_signup");
  const odd = await user("t<aken@example.test");
  const appSignup = await import("../src/app/api/v1/auth/signup/route");
  const senderCode = await import("../src/app/api/sender-code/route");
  for (const go of [
    (email: string) => post(appSignup, { firstName: "A", lastName: "B", email, handle: `samebad${++n}`, password: "a-long-test-pass-9431", agree: true, deviceId: "d".repeat(32) }),
    (email: string) => post(senderCode, { action: "send", email }),
  ])
    assert.deepEqual(await go(odd.email), await go("n<obody@example.test"));
});

test("one copy of the address pattern in server code: the browser's own hints are the only others", () => {
  const PATTERN = "[^\\s@]+@[^\\s@]+\\.[^\\s@]+$";
  const files: string[] = [];
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.tsx?$/.test(e.name)) files.push(p);
    }
  };
  const root = new URL("..", import.meta.url).pathname;
  walk(path.join(root, "src"));
  const withCopy = files.filter((f) => fs.readFileSync(f, "utf8").includes(PATTERN));
  const server = withCopy.filter((f) => !/^\s*["']use client["']/.test(fs.readFileSync(f, "utf8"))).map((f) => path.relative(root, f));
  // The admin log only matches text it already shows, to link it.
  assert.deepEqual(server.sort(), ["src/app/admin/log/page.tsx", "src/lib/email-normal.ts"]);
  // The admin invite form needs an ops session; the page's own code is checked instead.
  assert.match(fs.readFileSync(path.join(root, "src/app/admin/actions.ts"), "utf8"), /get\("emails"\).*\.map\(newEmail\)/);
});

test("asking to join a share link while signed in: an odd address saved long ago still works, since it's the account's own", async () => {
  const q = await db();
  await on("sharing");
  const owner = await user();
  const link = await shareLink(owner.id);
  const { requestAccess } = await import("../src/lib/share-links");
  const odd = await user("o:dd@example.test");
  const ask = (userId: number | null) => requestAccess(link as never, { email: odd.email, userId, name: "Odd", note: "", ip: freshIp() });
  await assert.rejects(ask(null), (e: Error) => e.message === "Enter a valid email.");
  assert.equal((await ask(odd.id)).status, "sent");
  assert.deepEqual(await q.all("SELECT email, user_id::int AS user_id FROM link_requests WHERE link_id = ?", link.id), [{ email: odd.email, user_id: odd.id }]);
});

test("staff: every bad address in an invite list is counted, and a null character in a takedown's email is an ordinary answer", async () => {
  const q = await db();
  const { createOpsSession } = await import("../src/lib/ops");
  const admin = await user("newemail-super@example.test");
  await q.run("UPDATE users SET totp_enabled_at = ? WHERE id = ?", Date.now(), admin.id);
  const jar = new Map<string, string>();
  await inRequest(jar, "192.0.2.41", () => createOpsSession(admin.id));
  const { inviteByEmail, openTakedown } = await import("../src/app/admin/actions");
  const invited = (await inRequest(jar, "192.0.2.41", () => inviteByEmail(form({ emails: "nope, a<b@example.test; bad@example good@example.test GOOD@example.test" })))).answer as { ok: boolean; message?: string };
  assert.equal(invited.ok, true, JSON.stringify(invited));
  assert.match(invited.message!, /Sending 1 invite .* skipped 3:/);
  const before = await q.count("SELECT COUNT(*) AS n FROM takedowns");
  for (const [what, email] of BAD) {
    await inRequest(jar, "192.0.2.41", () => openTakedown(form({ claimant: "C", claimant_email: email, track: "x" })));
    assert.equal(await q.count("SELECT COUNT(*) AS n FROM takedowns"), before, what);
  }
});
