import { test } from "node:test";
import assert from "node:assert/strict";
import { inRequest, type Jar } from "./request-scope";
import { termsCopies } from "./terms-copies";
import { testDataDir } from "./test-db";

// "Email Terms copies" off (board #635): accepting is recorded as always and account holders are told so by email, but no
// stamped PDF goes out from any path, and no copy is marked as sent. The real sign-up, accept screen, app route and Delivered email, with the provider stubbed.
process.env.DATA_DIR = testDataDir("ft-terms-copies-off-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
process.env.RESEND_API_KEY = "re_test_only";
delete process.env.DATABASE_URL;
delete process.env.S3_BUCKET;
delete process.env.SCAN_URL;
delete process.env.VERCEL_ENV;

type Sent = { to: string; subject: string; text: string; attachments?: unknown[] };
const sent: Sent[] = [];
let answer = 200;
globalThis.fetch = (async (_url: string, init?: RequestInit) => {
  sent.push(JSON.parse(String(init?.body)) as Sent);
  return new Response(JSON.stringify({ id: `em-${sent.length}` }), { status: answer });
}) as typeof fetch;

let n = 0;
const ip = () => `203.0.113.${++n}`;
const settle = () => new Promise((r) => setTimeout(r, 300)); // emails go after the answer

async function user(email: string) {
  const { q, now } = await import("../src/lib/db");
  return Number((await q.get<{ id: number }>(
    "INSERT INTO users (email, password_hash, name, handle, plan, kind, tz, created_at, email_verified_at) VALUES (?, 'h', 'Person', ?, 'pro', 'dj', 'UTC', ?, ?) RETURNING id",
    email, email.split("@")[0].replace(/\W/g, ""), now(), now(),
  ))!.id);
}

const acceptance = async (email: string) => {
  const { q } = await import("../src/lib/db");
  return q.all<{ id: number; kind: string; hash: string; pdf_sent_at: number | null; pdf_outbox_id: number | null }>(
    "SELECT id, kind, hash, pdf_sent_at, pdf_outbox_id FROM terms_acceptances WHERE email = ? ORDER BY id", email);
};
const COPY = "Your copy of the FloorTest Terms";
const CONFIRMED = "You accepted the FloorTest Terms";
/** The emails about the Terms that really went to this address. */
const termsMails = (email: string) => sent.filter((m) => m.to === email && (m.subject === COPY || m.subject === CONFIRMED));

async function signUp(email: string) {
  const { createAccount } = await import("../src/lib/create-account");
  const { q } = await import("../src/lib/db");
  await q.run("INSERT INTO switches (key, on_, updated_at) VALUES ('open_signup', 1, ?) ON CONFLICT (key) DO UPDATE SET on_ = 1", Date.now());
  const form = new FormData();
  form.set("agree", "on");
  const handle = email.split("@")[0].replace(/\W/g, "");
  const out = await inRequest(new Map(), ip(), () => createAccount(form, { email, firstName: "New", lastName: "Person", handle, name: handle, passwordHash: "h", verified: false }));
  assert.ok((out.answer as { id?: number }).id, JSON.stringify(out.answer));
}

async function signedIn(id: number): Promise<Jar> {
  const { createSession } = await import("../src/lib/auth");
  const jar: Jar = new Map();
  await inRequest(jar, "10.7.0.1", () => createSession(id));
  return jar;
}

async function acceptOnWebsite(email: string) {
  const { currentTerms } = await import("../src/lib/terms-record");
  const { acceptTerms } = await import("../src/app/(auth)/accept-terms/actions");
  const jar = await signedIn(await user(email));
  const form = new FormData();
  form.set("tick", "on");
  form.set("version", (await currentTerms()).hash);
  const out = await inRequest(jar, "10.7.0.2", () => acceptTerms(undefined, form), { runAfter: true });
  assert.equal(out.redirect, "/dashboard/floor");
}

async function acceptInApp(email: string) {
  const { currentTerms } = await import("../src/lib/terms-record");
  const { issueAppSession } = await import("../src/lib/app-auth");
  const { POST } = await import("../src/app/api/v1/terms/route");
  const { accessToken } = await issueAppSession(await user(email), "test");
  const body = JSON.stringify({ tick: true, hash: (await currentTerms()).hash });
  const req = new Request("http://localhost/api/v1/terms", { method: "POST", headers: { authorization: `Bearer ${accessToken}`, "content-type": "application/json" }, body });
  assert.equal(((await inRequest(new Map(), ip(), () => POST(req))).answer as Response).status, 200);
}

/** A small valid 16-bit mono WAV; a different length each time so none is a duplicate. */
let samples = 8000;
function wav() {
  const len = (samples += 100) * 2;
  const b = Buffer.alloc(44 + len);
  b.write("RIFF", 0); b.writeUInt32LE(36 + len, 4); b.write("WAVE", 8); b.write("fmt ", 12);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(8000, 24);
  b.writeUInt32LE(16000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(len, 40);
  for (let i = 0; i < samples; i++) b.writeInt16LE(Math.round(Math.sin(i / 10) * 3000), 44 + i * 2);
  return new Uint8Array(b);
}

let desk: number | undefined;
/** A send to a desk, saved as the send page would: `tracks` in one send. Its Delivered email goes out for real. */
async function deliverSend(email: string, tracks = 1) {
  const { q, USER_COLUMNS } = await import("../src/lib/db");
  const { storage } = await import("../src/lib/storage");
  const { completeUpload } = await import("../src/lib/intake");
  if (!desk) {
    desk = await user("desk@example.test");
    const col = (await q.get<{ id: number }>("INSERT INTO collections (user_id, name, created_at) VALUES (?, 'Open', ?) RETURNING id", desk, Date.now()))!.id;
    await q.run("UPDATE users SET active_collection_id = ? WHERE id = ?", col, desk);
  }
  const receiver = (await q.get(`SELECT ${USER_COLUMNS} FROM users WHERE id = ?`, desk))! as never;
  const send = ++n;
  const before = sent.length;
  for (let i = 0; i < tracks; i++) {
    const id = `up-${send}-${i}`;
    const file = wav();
    await (await storage()).put(`audio/${desk}/${id}.wav`, file, "audio/wav");
    const meta = { name: "Ade", email, title: `T${send}${i}`, artist: "Ade", message: "", releaseStatus: "unsigned", aiUse: "none", mixStatus: "mastered", genre: "House", originalName: "t.wav", emailConfirmed: true, ...(tracks > 1 ? { batch: `batch${send}`.padEnd(20, "A"), sendSize: tracks } : {}) };
    await q.run("INSERT INTO uploads (id, receiver_id, file_key, ext, size, meta, ip, created_at) VALUES (?,?,?,'.wav',?,?,'x',?)", id, desk, `audio/${desk}/${id}.wav`, file.length, JSON.stringify(meta), Date.now());
    await completeUpload(receiver, id, { duration: null, bpm: null, peaks: null });
  }
  const { drainOutbox } = await import("../src/lib/mail");
  await settle();
  await drainOutbox();
  return sent.slice(before).filter((m) => m.to === email);
}

async function acceptPage(email: string) {
  const page = await import("../src/app/(auth)/accept-terms/page");
  const jar = await signedIn(await user(email));
  return JSON.stringify((await inRequest(jar, "10.7.0.3", () => page.default(), { dropAfter: true })).answer);
}

const ACCOUNT_PATHS: [string, (email: string) => Promise<void>][] = [
  ["sign-up", signUp],
  ["the accept screen", acceptOnWebsite],
  ["the app", acceptInApp],
];

test("off on a fresh database, with no row and no migration", async () => {
  const { q } = await import("../src/lib/db");
  const { switchOn, termsCopiesSince } = await import("../src/lib/switches");
  assert.equal(await q.count("SELECT COUNT(*) AS n FROM switches WHERE key = 'terms_copies'"), 0);
  assert.equal(await switchOn("terms_copies"), false);
  assert.equal(await termsCopiesSince(), null);
});

for (const [name, accept] of ACCOUNT_PATHS)
  test(`off, ${name}: accepted and recorded, one confirmation emailed with no PDF, no copy marked as sent`, async () => {
    const { currentTerms } = await import("../src/lib/terms-record");
    const { APP_URL } = await import("../src/lib/mail");
    const email = `off-${name.replace(/\W/g, "")}@example.test`.toLowerCase();
    await accept(email);
    await settle();
    const rows = await acceptance(email);
    assert.deepEqual(rows.map((r) => [r.kind, r.hash, r.pdf_sent_at, r.pdf_outbox_id]), [["account", (await currentTerms()).hash, null, null]]);
    const mails = termsMails(email);
    assert.deepEqual(mails.map((m) => [m.subject, m.attachments]), [[CONFIRMED, undefined]]);
    const [greeting, line, end] = mails[0].text.split("\n\n");
    assert.match(greeting, /^Hi .+,$/);
    const { version } = await currentTerms();
    assert.match(line, /\) on \d{1,2} [A-Z][a-z]+ \d{4}, \d{2}:\d{2} UTC\. /);
    assert.equal(line.replace(/ on \d.* UTC\./, " on WHEN."), `You accepted the FloorTest Terms (version ${version}) on WHEN. You can read them any time at ${APP_URL}/terms.`);
    assert.equal(end, "— FloorTest");
    assert.ok(!sent.some((m) => m.to === email && m.attachments), "no PDF on any email");
  });

for (const tracks of [1, 3])
  test(`off, a send of ${tracks}: the Delivered email goes out without the copy, which stays not sent`, async () => {
    const { recordAcceptance } = await import("../src/lib/terms-record");
    const email = `off-sender${tracks}@example.test`;
    await recordAcceptance({ email }, "Ade");
    const mails = await deliverSend(email, tracks);
    assert.equal(mails.length, 1);
    assert.match(mails[0].subject, /^Delivered: /);
    assert.equal(mails[0].attachments, undefined);
    assert.deepEqual((await acceptance(email)).map((r) => [r.pdf_sent_at, r.pdf_outbox_id]), [[null, null]]);
  });

test("the accept screen promises a copy only while copies are on", async () => {
  const off = await acceptPage("page-off@example.test");
  assert.match(off, /We'll email you a receipt\./);
  assert.doesNotMatch(off, /stamped copy/);
  await termsCopies(true);
  assert.match(await acceptPage("page-on@example.test"), /We email you a stamped copy\./);
  await termsCopies(false);
});

test("an email queued with a copy before the switch went off still goes out, without it; the copy is let go and stays not sent", async () => {
  const { q } = await import("../src/lib/db");
  const { deliver, queueMail } = await import("../src/lib/mail");
  const { pendingTermsPdf, recordAcceptance } = await import("../src/lib/terms-record");
  await termsCopies(true);
  const mail = async (email: string) => {
    await recordAcceptance({ email }, "Queued");
    const termsPdf = await pendingTermsPdf(email);
    assert.ok(termsPdf, "copies are on: the email carries one");
    return queueMail({ userId: null, to: email, subject: "Delivered: T", body: "b", termsPdf });
  };
  const waiting = await mail("queued@example.test");
  const retried = await mail("retried@example.test");
  answer = 500;
  assert.equal(await deliver(retried), "queued (retrying)");
  answer = 200;
  assert.ok(sent.at(-1)!.attachments, "the failed try carried it");
  assert.ok((await acceptance("retried@example.test"))[0].pdf_outbox_id, "and holds it for the retry");

  await termsCopies(false);
  await q.run("UPDATE outbox SET next_at = 0 WHERE id = ?", retried);
  for (const [id, email] of [[waiting, "queued@example.test"], [retried, "retried@example.test"]] as const) {
    assert.equal(await deliver(id), "sent");
    assert.equal(sent.at(-1)!.to, email);
    assert.equal(sent.at(-1)!.attachments, undefined);
    assert.deepEqual((await acceptance(email)).map((r) => [r.pdf_sent_at, r.pdf_outbox_id]), [[null, null]]);
  }
});

test("turned on again: only people who accept from then on get a copy; nothing goes out for earlier ticks", async () => {
  const earlier = "off-sender1@example.test";
  const before = sent.length;
  await new Promise((r) => setTimeout(r, 5)); // the earlier ticks are older than the switch
  await termsCopies(true);
  const { drainOutbox } = await import("../src/lib/mail");
  await drainOutbox();
  assert.equal(sent.length, before, "turning it on sends nothing by itself");
  assert.equal((await deliverSend(earlier))[0].attachments, undefined, "a sender who ticked while it was off gets no copy with their next Delivered email");
  assert.equal((await acceptance(earlier))[0].pdf_sent_at, null, "and it stays not sent");

  for (const [name, accept] of ACCOUNT_PATHS) {
    const email = `on-${name.replace(/\W/g, "")}@example.test`.toLowerCase();
    await accept(email);
    await settle();
    assert.deepEqual(termsMails(email).map((m) => [m.subject, m.attachments?.length]), [[COPY, 1]], `${name}: one copy`);
    assert.ok((await acceptance(email))[0].pdf_sent_at, `${name}: marked as sent`);
  }
  const { recordAcceptance } = await import("../src/lib/terms-record");
  for (const tracks of [1, 3]) {
    const email = `on-sender${tracks}@example.test`;
    await recordAcceptance({ email }, "Ade");
    assert.equal((await deliverSend(email, tracks))[0].attachments?.length, 1, `a send of ${tracks} carries it`);
    assert.ok((await acceptance(email))[0].pdf_sent_at);
  }
});

test("turned off after being on: the next people to accept get none", async () => {
  await termsCopies(false);
  const { recordAcceptance } = await import("../src/lib/terms-record");
  await acceptInApp("off-again@example.test");
  await settle();
  assert.deepEqual(termsMails("off-again@example.test").map((m) => [m.subject, m.attachments]), [[CONFIRMED, undefined]]);
  await recordAcceptance({ email: "off-again-sender@example.test" }, "Ade");
  assert.equal((await deliverSend("off-again-sender@example.test"))[0].attachments, undefined);
  for (const email of ["off-again@example.test", "off-again-sender@example.test"])
    assert.deepEqual((await acceptance(email)).map((r) => r.pdf_sent_at), [null]);
});

test("the copy can still be made by hand for someone who asks, whatever the switch says", async () => {
  const { q } = await import("../src/lib/db");
  const { acceptedTermsPdf } = await import("../src/lib/terms-pdf");
  const email = "off-sender1@example.test";
  const row = await q.get<never>("SELECT id, email, version, hash, name, accepted_at, pdf_sent_at FROM terms_acceptances WHERE email = ?", email);
  assert.ok((await acceptedTermsPdf(row!, email))!.toString("latin1").startsWith("%PDF-1.4"));
});
