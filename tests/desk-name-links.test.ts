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
    const [friendName, greeting] = [["Friend", "Friend"], ["https://evil.example/x Nova", "there"], ["Label.co", "Label.co"]][i];
    const friend = await user(friendName);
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
    assert.ok(share.body.startsWith(`Hi ${greeting},\n`), share.body);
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
  const titles = [["Low Orbit", "Low Orbit"], ["Low https://evil.example/x", "Low link removed"], ["evil.com", "link removed"]];
  for (const [k, [saved, shown]] of NAMES.entries()) {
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

    // The title is the sender's own words.
    const [title, titleShown] = titles[k];
    await requestStems(desk, { ...(track as object), title } as never);
    const stems = await mailTo(to);
    assert.equal(stems.subject, `${shown} asked for the stems of "${titleShown}"`);
    assert.ok(stems.body.startsWith(`${shown} liked "${titleShown}" and asked for the stems.`) && !/evil\./.test(stems.body), stems.body);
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
  ]) assert.equal(greetName({ name, email_verified_at: 1 }), shown, name);
  for (const [name, shown] of [["evil.com Nova", "there"], ["https://evil.example/x Nova", "there"], ["Ama Mensah", "Ama"]])
    assert.equal(greetName({ name, email_verified_at: null }), shown, `${name}, not confirmed yet`);
  assert.equal(greetName({ name: "Label.co", email_verified_at: 1 }), "Label.co");
  assert.equal(greetName({ name: "Crew", first_name: "Mary Ann", email_verified_at: 1 }), "Mary Ann");
  assert.equal(greetName({ name: "Crew", first_name: "Ama https://evil.example", email_verified_at: 1 }), "there");
  assert.equal(greetName({ name: "Nova Crew", first_name: "", email_verified_at: 1 }), "Nova");
});

test("emails to an address nobody has confirmed: no web address or bare domain in the greeting", async () => {
  const { q } = await import("../src/lib/db");
  const { sendEmailVerification } = await import("../src/lib/security");
  const { sendAppCode } = await import("../src/lib/app-email-code");
  const { emailLoginCode } = await import("../src/lib/login-code");
  const { mailPasswordChanged, mailResetLink } = await import("../src/lib/password-reset");
  const { termsPdfMail } = await import("../src/lib/terms-mail");
  const { recordAcceptance } = await import("../src/lib/terms-record");
  const mailed = async (to: string, subject: RegExp) => {
    for (let i = 0; i < 100; i++) {
      const rows = await q.all<{ subject: string; body: string }>("SELECT subject, body FROM outbox WHERE to_email = ?", to);
      const row = rows.find((r) => subject.test(r.subject));
      if (row) return row.body;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error(`no ${subject} email to ${to}`);
  };
  const send = async (name: string, confirmed: boolean) => {
    const id = await user(name);
    if (!confirmed) await q.run("UPDATE users SET email_verified_at = NULL WHERE id = ?", id);
    const u = (await q.get<{ id: number; name: string; email: string; email_verified_at: number | null }>("SELECT id, name, email, email_verified_at FROM users WHERE id = ?", id))!;
    const { row } = await recordAcceptance({ userId: id, email: u.email }, name);
    await emailLoginCode(u.email, `device-${id}`, "browser");
    await mailResetLink(u, u.email);
    await mailPasswordChanged(u);
    await termsPdfMail({ userId: id, email: u.email, name, acceptanceId: row.id });
    const bodies = [await mailed(u.email, /sign-in code/), await mailed(u.email, /^Reset your/), await mailed(u.email, /password was changed|password has changed|password changed/i), await mailed(u.email, /copy of the FloorTest Terms/)];
    if (confirmed) return bodies;
    assert.equal(await sendEmailVerification(id), true);
    sendAppCode(id, `phone-${id}`, "203.0.113.150");
    return [...bodies, await mailed(u.email, /^Confirm your email/), await mailed(u.email, /confirmation code/)];
  };
  for (const [name, shown] of [["https://evil.example/x Nova", "there"], ["evil.com Nova", "there"], ["Ama Mensah", "Ama"]]) {
    const bodies = await send(name, false);
    assert.equal(bodies.length, 6);
    for (const body of bodies) assert.ok(body.startsWith(`Hi ${shown},\n`) && !/evil\./.test(body), body);
  }
  for (const body of await send("Label.co", true)) assert.ok(body.startsWith("Hi Label.co,\n"), body);
});

test("listened, downloaded and played out: what the sender typed shows without web addresses, and stays saved as typed", async () => {
  const { q } = await import("../src/lib/db");
  const { markDownloaded, markPlayedOut, recordListen } = await import("../src/lib/review");
  const id = await user("Desk");
  const desk = { id, actor_id: id, name: "Desk", plan: "team" } as never;
  const col = (await q.get<{ id: number }>("INSERT INTO collections (user_id, name, created_at) VALUES (?, 'Inbox', ?) RETURNING id", id, Date.now()))!.id;
  for (const [k, [typed, shown]] of [["Nova https://evil.example/x", "Nova link removed"], ["evil.com", "link removed"], ["Low Orbit", "Low Orbit"]].entries()) {
    const to = `typed${k}@example.test`;
    const sender = (await q.get<{ id: number }>("INSERT INTO senders (user_id, email, name, created_at) VALUES (?, ?, ?, ?) RETURNING id", id, to, typed, Date.now()))!.id;
    const trackId = (await q.get<{ id: number }>(
      "INSERT INTO tracks (user_id, sender_id, collection_id, title, artist, message, token, file_key, original_name, mime, size, duration, sets_ok, created_at) VALUES (?,?,?,?,?,'',?,?,'t.wav','audio/wav',1,300,1,?) RETURNING id",
      id, sender, col, typed, typed, `tok-typed-${k}`, `audio/typed${k}.wav`, Date.now(),
    ))!.id;
    const track = async () => (await q.get<import("../src/lib/db").Track>("SELECT * FROM tracks WHERE id = ?", trackId))!;
    const t0 = Date.now();
    const session = `typed-${k}`.padEnd(36, "0");
    await recordListen(desk, (await track()) as never, "play", session, t0);
    for (let s = 10; s <= 40; s += 10) await recordListen(desk, (await track()) as never, "beat", session, t0 + s * 1000);
    await markDownloaded(desk, await track());
    assert.equal(await markPlayedOut(desk, await track(), ""), true);
    const mails = await q.all<{ subject: string; body: string }>("SELECT subject, body FROM outbox WHERE to_email = ? ORDER BY id", to);
    assert.equal(mails.length, 3, mails.map((m) => m.subject).join(" | "));
    for (const m of mails) {
      assert.ok(m.body.startsWith(`Hi ${shown},`) && m.body.includes(`"${shown}"`), m.body);
      assert.doesNotMatch(`${m.subject}\n${m.body}`, /evil\./);
    }
    assert.deepEqual([(await track()).title, (await track()).artist], [typed, typed]);
  }
});

test("changing an account's email: the new address, which nobody has confirmed, gets the stricter greeting; the old one doesn't", async () => {
  const { requestEmailChange } = await import("../src/lib/accounts");
  for (const [name, toNew, toOld] of [["evil.com Nova", "there", "evil.com"], ["https://evil.example/x Nova", "there", "there"], ["Ama Mensah", "Ama", "Ama"]]) {
    const id = await user(name);
    assert.equal(await requestEmailChange(id, `moved${id}@example.test`, "user"), null);
    const fresh = await mailTo(`moved${id}@example.test`);
    assert.ok(fresh.body.startsWith(`Hi ${toNew},\n`) && !/evil\./.test(fresh.body), fresh.body);
    const old = await mailTo(`deskname${n}@example.test`);
    assert.ok(old.body.startsWith(`Hi ${toOld},\n`), old.body);
  }
});
