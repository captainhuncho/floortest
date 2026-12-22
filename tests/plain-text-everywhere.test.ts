import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { agreeTerms } from "./agree-terms";
import { testDataDir } from "./test-db";
import { form, inRequest } from "./request-scope";

// Typed text is plain text on every path that saves or emails it, the app's included.
process.env.DATA_DIR = testDataDir("ft-plain-text-everywhere-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.RESEND_API_KEY;
delete process.env.S3_BUCKET;
delete process.env.TURNSTILE_SITE_KEY;
delete process.env.TURNSTILE_SECRET_KEY;
delete process.env.VERCEL_ENV;

const IP = "203.0.113.130";
const OUTSIDE = "https://music.example.com/x";
const OLD_NAME = `Crew\n\nAB12CD34\n\nOpen: ${OUTSIDE}`;
const PLAIN_KIND = { optional: false, reserved: false };

const db = async () => (await import("../src/lib/db")).q;
const on = async (key: string) => void (await (await db()).run("INSERT INTO switches (key, on_, updated_at) VALUES (?, 1, ?) ON CONFLICT (key) DO UPDATE SET on_ = 1", key, Date.now()));

let n = 0;
async function desk(name = `Desk ${n + 1}`) {
  const q = await db();
  const { createSession } = await import("../src/lib/auth");
  const k = ++n;
  const t = Date.now();
  const id = Number(
    (await q.get<{ id: number }>(
      "INSERT INTO users (email, password_hash, name, first_name, last_name, handle, plan, kind, tz, created_at, email_verified_at, identity_status) VALUES (?, 'h', ?, 'Ada', 'Mensah', ?, 'free', 'dj', 'UTC', ?, ?, 'verified') RETURNING id",
      `every${k}@example.test`, name, `everyuser${k}`, t, t,
    ))!.id,
  );
  await agreeTerms(id);
  const jar = new Map<string, string>();
  await inRequest(jar, IP, () => createSession(id));
  const sender = (await q.get<{ id: number }>("INSERT INTO senders (user_id, email, name, created_at) VALUES (?, ?, 'Sam', ?) RETURNING id", id, `sam${k}@example.test`, t))!.id;
  const track = async (title = "Low Orbit", artist = "Nova") =>
    (await q.get<{ id: number }>(
      "INSERT INTO tracks (user_id, sender_id, title, artist, token, file_key, original_name, mime, size, created_at) VALUES (?,?,?,?,?,'k','t.wav','audio/wav',1,?) RETURNING id",
      id, sender, title, artist, `tok-every-${crypto.randomUUID()}`, t,
    ))!.id;
  return { id, jar, sender, track, handle: `everyuser${k}` };
}

const lastMail = async (userId: number) => (await (await db()).get<{ subject: string; body: string }>("SELECT subject, body FROM outbox WHERE user_id = ? ORDER BY id DESC LIMIT 1", userId))!;
const post = (url: string, data: unknown, headers: Record<string, string> = {}) =>
  new Request(`http://localhost${url}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(data) });

/** The outside address shows as text, and nothing from a name becomes a block of its own. */
async function plainInEmail(mail: { subject: string; body: string }) {
  const { emailHtml, parseBody } = await import("../src/lib/email-html");
  const html = emailHtml(mail.subject, mail.body, PLAIN_KIND);
  assert.doesNotMatch(html, /href="[^"]*music\.example\.com/, mail.body);
  assert.equal(parseBody(mail.body).blocks.filter((b) => b.kind === "code").length, 0, mail.body);
  return html;
}

test("a waiting reply edited by the approver is cleaned before it is sent, and reaches the sender as one quote", async () => {
  const q = await db();
  await on("teams");
  const d = await desk("Label.co");
  const writer = await desk();
  const track = await d.track();
  const held = (await q.get<{ id: number }>(
    "INSERT INTO held_replies (account_id, author_id, sender_id, track_id, body, status, created_at) VALUES (?,?,?,?,'Draft','waiting',?) RETURNING id",
    d.id, writer.id, d.sender, track, Date.now(),
  ))!.id;
  const { answerHeldReply } = await import("../src/app/dashboard/actions/account-team");
  await inRequest(d.jar, IP, () => answerHeldReply(held, true, form({ body: `Lo\u0000ve it\n  1.  Nova\n${OUTSIDE}\nAB12CD34` })), { dropAfter: true });
  assert.equal((await q.get<{ status: string }>("SELECT status FROM held_replies WHERE id = ?", held))?.status, "sent");
  const mail = await lastMail(d.id);
  assert.ok(mail, "the reply was queued");
  const { parseBody } = await import("../src/lib/email-html");
  const { blocks } = parseBody(mail.body);
  assert.deepEqual(blocks[0], { kind: "quote", lines: ["Love it", "  1.  Nova", OUTSIDE, "AB12CD34"] });
  assert.equal(blocks.filter((b) => b.kind === "quote").length, 1);
  const html = await plainInEmail(mail);
  assert.ok(html.includes(OUTSIDE), "the address stays, as text");
  assert.equal(mail.subject, 'Label.co replied about "Low Orbit"', "the desk's own name stays as written");
  assert.ok(mail.body.includes("\n\n— Label.co\n"));
  assert.match(html, /overflow:hidden;opacity:0">Love it /, "the inbox preview starts with the reply");
});

test("a waiting reply the approver emptied isn't sent: it stays waiting, and can still be sent or turned down", async () => {
  const q = await db();
  await on("teams");
  const d = await desk();
  const writer = await desk();
  const { answerHeldReply } = await import("../src/app/dashboard/actions/account-team");
  const hold = async () =>
    (await q.get<{ id: number }>(
      "INSERT INTO held_replies (account_id, author_id, sender_id, track_id, body, status, created_at) VALUES (?,?,?,?,'First words','waiting',?) RETURNING id",
      d.id, writer.id, d.sender, await d.track(), Date.now(),
    ))!.id;
  const answer = (id: number, send: boolean, fields: Record<string, string>) => inRequest(d.jar, IP, () => answerHeldReply(id, send, form(fields)), { dropAfter: true });
  const row = (id: number) => q.get("SELECT status, decided_by, decided_at FROM held_replies WHERE id = ?", id);
  const mails = () => q.count("SELECT COUNT(*) AS n FROM outbox WHERE user_id = ?", d.id);

  const held = await hold();
  const before = await mails();
  for (const fields of [{ body: "" }, { body: " \n\t " }, { body: "\u0000" }, {}] as Record<string, string>[]) {
    await answer(held, true, fields);
    assert.deepEqual(await row(held), { status: "waiting", decided_by: null, decided_at: null }, JSON.stringify(fields));
  }
  assert.equal(await mails(), before, "nothing was sent");
  assert.equal(await q.count("SELECT COUNT(*) AS n FROM account_log WHERE user_id = ? AND action = 'reply_approved'", d.id), 0, "and nothing says it was");

  await answer(held, true, { body: "First words" });
  assert.equal(((await row(held)) as { status: string }).status, "sent");
  assert.ok((await lastMail(d.id)).body.includes("First words"));
  const other = await hold();
  await answer(other, false, { body: "" });
  assert.equal(((await row(other)) as { status: string }).status, "rejected", "an emptied box can still be turned down");
});

test("app sign-up saves one-line names, and a team invite shows an old name as one line", async () => {
  const q = await db();
  await on("open_signup");
  const { POST } = await import("../src/app/api/v1/auth/signup/route");
  const email = "everyapp@example.test";
  const body = { firstName: "Ada\u0000\n", lastName: "Men\tsah", name: "Crew\n\nAB12CD34", email, handle: "everyapp", password: `${crypto.randomUUID()}-Aa1`, agree: true, deviceId: crypto.randomBytes(24).toString("base64url") };
  const r = (await inRequest(new Map(), "203.0.113.131", () => POST(post("/api/v1/auth/signup", body)))).answer as Response;
  assert.equal(r.status, 202, await r.clone().text());
  assert.deepEqual(await q.get("SELECT first_name, last_name, name FROM users WHERE email = ?", email), { first_name: "Ada", last_name: "Men sah", name: "Crew AB12CD34" });

  const d = await desk(OLD_NAME);
  const { mailTeamInvite } = await import("../src/lib/team-invite-mail");
  await mailTeamInvite({ id: d.id, name: OLD_NAME, handle: d.handle, actor_id: d.id, actor_name: OLD_NAME } as never, "secret-for-test", "new@example.test", "member");
  await plainInEmail(await lastMail(d.id));
});

test("notes from the app keep their lines and lose hidden characters", async () => {
  const q = await db();
  const d = await desk();
  const track = await d.track();
  const { issueAppSession } = await import("../src/lib/app-auth");
  const { accessToken } = await issueAppSession(d.id, "test");
  const auth = { authorization: `Bearer ${accessToken}` };
  const ctx = (id: number) => ({ params: Promise.resolve({ id: String(id) }) }) as never;
  const onTrack = await import("../src/app/api/v1/tracks/[id]/note/route");
  const onContact = await import("../src/app/api/v1/contacts/[id]/notes/route");
  const typed = "Set\u0000list\n  1.  Nova\u202E";
  const a = (await inRequest(new Map(), IP, () => onTrack.POST(post(`/api/v1/tracks/${track}/note`, { body: typed }, auth), ctx(track)), { dropAfter: true })).answer as Response;
  const b = (await inRequest(new Map(), IP, () => onContact.POST(post(`/api/v1/contacts/${d.sender}/notes`, { body: typed }, auth), ctx(d.sender)), { dropAfter: true })).answer as Response;
  assert.deepEqual([a.status, b.status], [200, 200]);
  const saved = await q.all<{ detail: string }>("SELECT detail FROM events WHERE user_id = ? AND type = 'note'", d.id);
  assert.deepEqual(saved.map((x) => x.detail), ["Setlist\n  1.  Nova", "Setlist\n  1.  Nova"]);
});

test("only our own addresses are links in an email, unless staff wrote it", async () => {
  const { emailHtml } = await import("../src/lib/email-html");
  const { env } = await import("../src/lib/env");
  const body = `Hi,\n\nSee ${OUTSIDE} and ${env.appUrl}/sent\n\n• ${OUTSIDE}\n  ${OUTSIDE}`;
  const html = emailHtml("Hi", body, PLAIN_KIND);
  assert.doesNotMatch(html, /href="[^"]*music\.example\.com/);
  assert.equal(html.split(OUTSIDE).length - 1, 4, "shown as text: three in the email and once in the inbox preview");
  assert.ok(html.includes(`href="${env.appUrl}/sent"`));
  const { ownLink } = await import("../src/lib/email-html");
  assert.equal(ownLink(`${env.appUrl}/sent`), true);
  for (const odd of [`${env.appUrl}\\@music.example.com/x`, `${env.appUrl}/\\music.example.com`]) assert.equal(ownLink(odd), false, odd);
  assert.ok(emailHtml("News", body, { ...PLAIN_KIND, outsideLinks: true }).includes(`href="${OUTSIDE}"`));
});

test("digest, reminder and sender emails show old names and titles as one line of text", async () => {
  const q = await db();
  const d = await desk(OLD_NAME);
  await q.run("UPDATE senders SET name = ? WHERE id = ?", OLD_NAME, d.sender);
  const track = await d.track(OLD_NAME, OLD_NAME);
  const { sendDigest, warnExpiring } = await import("../src/lib/notify");
  await q.run("UPDATE users SET notify_submissions = 'digest' WHERE id = ?", d.id);
  assert.equal(await sendDigest(d.id), 1);
  await plainInEmail(await lastMail(d.id));

  const day = 86_400_000;
  await q.run("UPDATE tracks SET created_at = ? WHERE id = ?", Date.now() - 20 * day, track);
  const { runNudges } = await import("../src/lib/jobs");
  await runNudges();
  const nudge = await lastMail(d.id);
  assert.match(nudge.subject, /still waiting/);
  await plainInEmail(nudge);

  await q.run("UPDATE tracks SET created_at = ? WHERE id = ?", Date.now() - 88 * day, track);
  await warnExpiring();
  const warning = await lastMail(d.id);
  assert.match(warning.subject, /will be deleted/);
  await plainInEmail(warning);

  const { emailText } = await import("../src/lib/email-copy");
  for (const id of ["listened", "downloaded", "played_out", "delivered"] as const)
    await plainInEmail(await emailText(id, { sender: OLD_NAME, receiver: OLD_NAME, title: OLD_NAME, artist: OLD_NAME, receipt_url: "r", sent_url: "s", note: "", for_collection: ` for ${OLD_NAME}` }));
});

test("an old name with a double space keeps the Verified mark when nothing is changed, and a new name loses it", async () => {
  const q = await db();
  const status = async (id: number) => (await q.get<{ s: string }>("SELECT identity_status AS s FROM users WHERE id = ?", id))?.s;
  const { updateSettings } = await import("../src/app/dashboard/actions/settings");
  const web = await desk("Nova  Rios");
  const save = (name: string) => inRequest(web.jar, IP, () => updateSettings(undefined, form({ handle: web.handle, name, first_name: "Ada", last_name: "Mensah" })), { dropAfter: true });
  assert.deepEqual((await save("Nova  Rios")).answer, { ok: true });
  assert.equal(await status(web.id), "verified");
  await save("Someone Else");
  assert.notEqual(await status(web.id), "verified");

  const app = await desk("Nova  Rios");
  const { issueAppSession } = await import("../src/lib/app-auth");
  const { accessToken } = await issueAppSession(app.id, "test");
  const route = await import("../src/app/api/v1/settings/profile/route");
  const send = async (data: unknown) => ((await inRequest(new Map(), IP, () => route.POST(post("/api/v1/settings/profile", data, { authorization: `Bearer ${accessToken}` })), { dropAfter: true })).answer as Response).status;
  assert.equal(await send({ kindNote: "Club nights" }), 200);
  assert.equal(await status(app.id), "verified");
  assert.equal(await send({ name: "Someone Else" }), 200);
  assert.notEqual(await status(app.id), "verified");
});

test("a pause message, feedback, a waitlist entry, a newsletter sign-up and a cue label are saved as plain text", async () => {
  const q = await db();
  const d = await desk();
  const { pauseDesk } = await import("../src/lib/link-pause");
  assert.equal(await pauseDesk(d.id, "Back\u0000 soon\n  in May\u202E", null), "Back soon\n  in May");
  const { fileFeedback } = await import("../src/lib/feedback");
  await inRequest(d.jar, IP, () => fileFeedback({ id: d.id, actor_id: d.id }, "Idea", "Mo\u0000re\ncolour", "/a\u0000b"));
  assert.deepEqual(await q.get("SELECT message, page FROM contact_messages WHERE user_id = ?", d.id), { message: "More\ncolour", page: "/ab" });
  const { addToWaitlist } = await import("../src/lib/waitlist");
  await addToWaitlist({ email: "everywait@example.test", name: "Ada", role: "D\u0000J", link: "https://a\u0000.example", note: "Hi\u0000\nthere", source: "ba\u0000r" });
  assert.deepEqual(await q.get("SELECT role, link, note, source FROM waitlist WHERE email = 'everywait@example.test'"), { role: "DJ", link: "https://a.example", note: "Hi\nthere", source: "bar" });
  const { subscribe } = await import("../src/lib/newsletter");
  await subscribe("everynews@example.test", false, "ho\u0000me");
  assert.deepEqual(await q.get("SELECT source FROM newsletter_subscribers WHERE email = 'everynews@example.test'"), { source: "home" });
  const { parseCues } = await import("../src/lib/cues");
  assert.deepEqual(parseCues(JSON.stringify([{ at: 1, label: " Dr\u0000op\u0007 " }])), [{ at: 1, label: "Drop" }]);
});

test("the contact form refuses an email address with a slash or a colon", async () => {
  const { sendContact } = await import("../src/app/contact/actions");
  for (const [i, email] of ["https://a@music.example", "a@music.example/x", "a:b@music.example"].entries()) {
    const r = (await inRequest(new Map(), `203.0.113.${140 + i}`, () => sendContact(undefined, form({ name: "Ada", email, topic: "General", message: "Hi" })))).answer as { error?: string };
    assert.equal(r?.error, "Enter a valid email so we can reply.", email);
  }
});
