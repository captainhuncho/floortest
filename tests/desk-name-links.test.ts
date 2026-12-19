import { test } from "node:test";
import assert from "node:assert/strict";
import { agreeTerms } from "./agree-terms";
import { testDataDir } from "./test-db";
import { form, inRequest } from "./request-scope";

// A desk's or callout's name in a team invite, a share email, a reply or a stems request (owner, 19 Dec): a full web
// address shows as "link removed", a name like "Label.co" stays as typed, and no name is refused.
process.env.DATA_DIR = testDataDir("ft-desk-name-links-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.RESEND_API_KEY;
delete process.env.VERCEL_ENV;

/** [the name as saved, the name the emails show]. The third was saved before names were cleaned. */
const NAMES: [string, string][] = [
  ["Label.co", "Label.co"],
  ["Nova https://evil.example/x", "Nova link removed"],
  ["Nova\nHTTP://evil.example www.evil.example", "Nova link removed link removed"],
];
/** The callout's name for each desk above, saved and shown, in the same order. */
const CALLOUTS: [string, string][] = [
  ["Label.co Demos", "Label.co Demos"],
  ["Demos https://evil.example/y", "Demos link removed"],
  ["Demos\nwww.evil.example", "Demos link removed"],
];
const EVIL = /evil\.example/i;

let n = 0;
async function user(name: string) {
  const { q } = await import("../src/lib/db");
  const t = Date.now();
  const k = ++n;
  return Number((await q.get<{ id: number }>(
    "INSERT INTO users (email, password_hash, name, handle, plan, kind, tz, created_at, email_verified_at) VALUES (?, 'h', ?, ?, 'team', 'label', 'UTC', ?, ?) RETURNING id",
    `deskname${k}@example.test`, name, `deskname${k}`, t, t,
  ))!.id);
}
const mailTo = async (to: string) => {
  const { q } = await import("../src/lib/db");
  // Share emails are written just after the answer, so wait for the first one.
  for (let i = 0; i < 100; i++) {
    const row = await q.get<{ subject: string; body: string }>("SELECT subject, body FROM outbox WHERE to_email = ? ORDER BY id DESC LIMIT 1", to);
    if (row) return row;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`no email to ${to}`);
};

test("a full web address is found with anything stuck to its front and with any scheme; names that only look close stay", async () => {
  const { noFullLinks, noLinks } = await import("../src/lib/mail");
  for (const [typed, shown] of [
    ["xhttps://evil.com", "link removed"],
    ["_https://evil.com", "_link removed"],
    ["1www.evil.com", "1link removed"],
    ["Nova ftp://evil.com/a", "Nova link removed"],
    ["Nova myapp://open?x=1 end", "Nova link removed end"],
  ]) {
    assert.equal(noFullLinks(typed), shown);
    assert.equal(noLinks(typed), shown);
  }
  for (const name of ["Label.co", "Awww... yes", "A / B // C", "www", "12:30 http"]) assert.equal(noFullLinks(name), name);
});

test("team invites: the desk's name and the person's name", async () => {
  const { mailTeamInvite } = await import("../src/lib/team-invite-mail");
  for (const [saved, shown] of NAMES) {
    const id = await user(saved);
    const to = `invitee${id}@example.test`;
    await mailTeamInvite({ id, name: saved, handle: "deskname", actor_id: id, actor_name: saved }, "sekret", to, "member");
    const own = await mailTo(to);
    assert.equal(own.subject, `${shown} invited you to their team on FloorTest`);
    assert.ok(own.body.includes(`${shown} invited you to join their team`) && !EVIL.test(own.body), own.body);
    await mailTeamInvite({ id, name: saved, handle: "deskname", actor_id: id + 1000, actor_name: saved }, "sekret", to, "member");
    const other = await mailTo(to);
    assert.equal(other.subject, `${shown} invited you to ${shown}'s team on FloorTest`);
    assert.ok(!EVIL.test(other.body), other.body);
  }
});

test("shared collections: the desk's name in the share email and in the answer to a request; the callout's name the same way", async () => {
  const { q } = await import("../src/lib/db");
  await q.run("INSERT INTO switches (key, on_, updated_at) VALUES ('sharing', 1, ?) ON CONFLICT (key) DO UPDATE SET on_ = 1", Date.now());
  const { createSession } = await import("../src/lib/auth");
  const { createLink, requestAccess } = await import("../src/lib/share-links");
  const { addLinkRecipients, answerLinkRequest } = await import("../src/app/dashboard/actions/links");
  for (const [i, [saved, shown]] of NAMES.entries()) {
    const [callout, calloutShown] = CALLOUTS[i];
    const id = await user(saved);
    await agreeTerms(id);
    const friend = await user("Friend");
    const people = (await q.get<{ email: string; handle: string }>("SELECT email, handle FROM users WHERE id = ?", friend))!;
    const jar = new Map<string, string>();
    await inRequest(jar, "203.0.113.140", () => createSession(id));
    const col = (await q.get<{ id: number }>("INSERT INTO collections (user_id, name, created_at) VALUES (?, ?, ?) RETURNING id", id, callout, Date.now()))!.id;
    await createLink({ id, actor_id: id }, col, { permission: "listen", days: null, requests: true });
    const link = (await q.get<{ id: number }>("SELECT * FROM collection_links WHERE collection_id = ?", col))!;
    const added = await inRequest(jar, "203.0.113.140", () => addLinkRecipients(link.id, null as never, form({ who: `@${people.handle}`, permission: "listen" })), { runAfter: true });
    assert.equal((added.answer as { added: number }).added, 1);
    const share = await mailTo(people.email);
    assert.equal(share.subject, `${shown} shared "${calloutShown}" with you`);
    assert.ok(share.body.includes(`${shown} shared a private collection with you on FloorTest: "${calloutShown}"`) && !EVIL.test(share.body), share.body);

    for (const [decision, subject] of [["approve", `${shown} let you in`], ["decline", `About your request to ${shown}`]] as const) {
      const email = `asks-${decision}-${id}@example.test`;
      await requestAccess(link as never, { email, userId: null, name: "Asks", note: "", ip: `203.0.113.${++n}` });
      const asked = (await q.get<{ id: number }>("SELECT id FROM link_requests WHERE email = ?", email))!;
      await inRequest(jar, "203.0.113.140", () => answerLinkRequest(asked.id, decision, form({ permission: "listen" })), { runAfter: true });
      const answer = await mailTo(email);
      assert.equal(answer.subject, subject);
      assert.ok(!EVIL.test(answer.body), answer.body);
    }
  }
});

test("a reply to a sender and a request for stems: the desk's name in the subject and the email", async () => {
  const { q } = await import("../src/lib/db");
  await q.run("INSERT INTO feature_switches (feature, plans, users, updated_at) VALUES ('stems', '[\"team\"]', '[]', ?) ON CONFLICT (feature) DO UPDATE SET plans = excluded.plans", Date.now());
  const { reply } = await import("../src/lib/review");
  const { requestStems } = await import("../src/lib/stems");
  for (const [saved, shown] of NAMES) {
    const id = await user(saved);
    const desk = { id, name: saved, plan: "team", actor_id: id } as never;
    const col = (await q.get<{ id: number }>("INSERT INTO collections (user_id, name, created_at) VALUES (?, 'Inbox', ?) RETURNING id", id, Date.now()))!.id;
    const to = `sender${id}@example.test`;
    const sender = (await q.get("INSERT INTO senders (user_id, email, name, created_at) VALUES (?, ?, 'S', ?) RETURNING *", id, to, Date.now())) as never as { id: number };
    const track = (await q.get(
      "INSERT INTO tracks (user_id, sender_id, collection_id, title, artist, message, token, file_key, original_name, mime, size, created_at) VALUES (?,?,?,'Low Orbit','A','',?,?,'t.wav','audio/wav',1,?) RETURNING *",
      id, sender.id, col, `tok-${id}`, `audio/${id}.wav`, Date.now(),
    )) as never;

    await reply(desk, sender as never, track, "Love it");
    const answered = await mailTo(to);
    assert.equal(answered.subject, `${shown} replied about "Low Orbit"`);
    assert.ok(answered.body.includes(`\n\n— ${shown}\n`) && !EVIL.test(answered.body), answered.body);

    await reply(desk, sender as never, undefined, "Hello");
    const message = await mailTo(to);
    assert.equal(message.subject, `Message from ${shown}`);
    assert.ok(!EVIL.test(message.body), message.body);

    await requestStems(desk, track);
    const stems = await mailTo(to);
    assert.equal(stems.subject, `${shown} asked for the stems of "Low Orbit"`);
    assert.ok(stems.body.startsWith(`${shown} liked "Low Orbit" and asked for the stems.`) && !EVIL.test(stems.body), stems.body);
  }
});

test("the name an email starts with: the first word, or \"there\" when it holds a full web address", async () => {
  const { greetName } = await import("../src/lib/mail");
  for (const [name, shown] of [
    ["Ama Mensah", "Ama"],
    ["  Ama", "Ama"],
    ["Label.co Records", "Label.co"],
    ["Nova https://evil.example/x", "Nova"],
    ["https://evil.example/x Nova", "there"],
    ["xwww.evil.example Nova", "there"],
    ["", "there"],
  ]) assert.equal(greetName({ name }), shown, name);
  assert.equal(greetName({ name: "Crew", first_name: "Mary Ann" }), "Mary Ann");
  assert.equal(greetName({ name: "Crew", first_name: "Ama https://evil.example" }), "there");
  assert.equal(greetName({ name: "Nova Crew", first_name: "" }), "Nova");

  // The first email an address gets, before anyone has shown it's theirs.
  const { q } = await import("../src/lib/db");
  const { sendEmailVerification } = await import("../src/lib/security");
  for (const [name, shown] of [["https://evil.example/x Nova", "there"], ["Nova https://evil.example/x", "Nova"], ["Label.co", "Label.co"], ["Ama Mensah", "Ama"]]) {
    const id = await user(name);
    await q.run("UPDATE users SET email_verified_at = NULL WHERE id = ?", id);
    assert.equal(await sendEmailVerification(id), true);
    const { body } = await mailTo((await q.get<{ email: string }>("SELECT email FROM users WHERE id = ?", id))!.email);
    assert.ok(body.startsWith(`Hi ${shown},\n\nConfirm this is your email`) && !EVIL.test(body), body);
  }
});
