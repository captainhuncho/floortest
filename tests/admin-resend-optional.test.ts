import { test } from "node:test";
import assert from "node:assert/strict";
import { testDataDir } from "./test-db";
import { inRequest, type Jar } from "./request-scope";

// Board #221: Ops → Resend never sends an optional email (digests, news, nudges: the ones with an unsubscribe link).
// A resent copy would go out as an ordinary email and skip the person's choices, so optional mail only goes out on its
// own next run. Emails holding a hidden sign-in code or private link keep their own refusal; ordinary emails resend.
process.env.DATA_DIR = testDataDir("ft-admin-resend-optional-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
process.env.ADMIN_EMAILS = "resend-super@example.test";
delete process.env.DATABASE_URL;
delete process.env.RESEND_API_KEY;
delete process.env.VERCEL_ENV;

const OPTIONAL = "This is an optional email (digest, news or nudge), so it isn't resent. It goes out again on its next run if they still want it.";
const PRIVATE = "This email held a sign-in code or private link, so it can't be resent. Ask them to request a new one.";

let n = 0;
async function person(email: string, totp = false) {
  const { q, now } = await import("../src/lib/db");
  n++;
  return Number((await q.get<{ id: number }>(
    "INSERT INTO users (email, password_hash, name, handle, plan, kind, tz, created_at, email_verified_at, totp_enabled_at) VALUES (?, 'h', ?, ?, 'free', 'dj', 'UTC', ?, ?, ?) RETURNING id",
    email, `Resend ${n}`, `resend${n}`, now(), now(), totp ? now() : null,
  ))!.id);
}

let jar: Jar | undefined;
let admin: number | undefined;
async function asAdmin() {
  if (!jar) {
    const { createOpsSession } = await import("../src/lib/ops");
    admin = await person("resend-super@example.test", true);
    jar = new Map();
    await inRequest(jar, "192.0.2.40", () => createOpsSession(admin!));
  }
  return jar;
}

/** A row in the outbox as the Email log stores it, already sent. */
async function stored(row: { userId: number | null; to: string; subject: string; body: string; optional: 0 | 1 }) {
  const { q, now } = await import("../src/lib/db");
  return Number((await q.get<{ id: number }>(
    `INSERT INTO outbox (user_id, to_email, subject, body, status, audience, created_at, idem_key, attempts, optional, reserved)
     VALUES (?, ?, ?, ?, 'sent', 'receiver', ?, ?, 1, ?, 0) RETURNING id`,
    row.userId, row.to, row.subject, row.body, now(), `resend-test-${++n}`, row.optional,
  ))!.id);
}

async function resend(id: number) {
  const { resendEmail } = await import("../src/app/admin/actions");
  return (await inRequest(await asAdmin(), "192.0.2.40", () => resendEmail(id))).answer as { ok: boolean; error?: string; message?: string };
}

const queuedTo = async (to: string) => {
  const { q } = await import("../src/lib/db");
  return q.count("SELECT COUNT(*) AS n FROM outbox WHERE to_email = ? AND status <> 'sent'", to);
};
const resentLogged = async () => {
  const { q } = await import("../src/lib/db");
  return q.count("SELECT COUNT(*) AS n FROM admin_log WHERE admin_id = ? AND action = 'resent email'", admin ?? 0);
};

test("an optional email whose stored copy hides its unsubscribe link is refused as optional; nothing is queued", async () => {
  const { HIDDEN } = await import("../src/lib/mail");
  const to = "opt-new@example.test";
  const id = await stored({ userId: await person(to), to, subject: "Your week", body: `3 new tracks\n\n—\nStop these emails: https://floortest.test/unsubscribe/${HIDDEN}`, optional: 1 });
  assert.deepEqual(await resend(id), { ok: false, error: OPTIONAL });
  assert.equal(await queuedTo(to), 0);
});

test("an older optional email that still shows its unsubscribe link is refused; nothing is queued", async () => {
  const to = "opt-old@example.test";
  const id = await stored({ userId: await person(to), to, subject: "Your week", body: "3 new tracks\n\n—\nStop these emails: https://floortest.test/unsubscribe/abcdef123456", optional: 1 });
  assert.deepEqual(await resend(id), { ok: false, error: OPTIONAL });
  assert.equal(await queuedTo(to), 0);
});

test("an optional email with no account attached is refused", async () => {
  const to = "opt-nouser@example.test";
  const id = await stored({ userId: null, to, subject: "News", body: "What's new this month", optional: 1 });
  assert.deepEqual(await resend(id), { ok: false, error: OPTIONAL });
  assert.equal(await queuedTo(to), 0);
});

test("an optional email stays refused after the person turns that email type back on", async () => {
  const { q } = await import("../src/lib/db");
  const to = "opt-backon@example.test";
  const userId = await person(to);
  const id = await stored({ userId, to, subject: "News", body: "What's new this month", optional: 1 });
  await q.run("UPDATE users SET notify_product = 1, notify_submissions = 'digest', notify_alerts = 1, notify_marketing = 1 WHERE id = ?", userId);
  assert.deepEqual(await resend(id), { ok: false, error: OPTIONAL });
  assert.equal(await queuedTo(to), 0);
});

test("an ordinary email (a receipt) still resends, held for Undo, as an ordinary email", async () => {
  const { q } = await import("../src/lib/db");
  const to = "receipt@example.test";
  const id = await stored({ userId: null, to, subject: "Your track arrived", body: "We got Night Drive.", optional: 0 });
  const out = await resend(id);
  assert.equal(out.ok, true, JSON.stringify(out));
  assert.equal(out.message, `Resending to ${to}`);
  const copy = await q.get<{ subject: string; optional: number }>("SELECT subject, optional FROM outbox WHERE to_email = ? AND id <> ?", to, id);
  assert.deepEqual({ ...copy }, { subject: "Your track arrived", optional: 0 });
  assert.equal(await resentLogged(), 1, "the resend is logged");
});

test("an email that hid a sign-in code keeps its own refusal", async () => {
  const { HIDDEN } = await import("../src/lib/mail");
  const to = "code@example.test";
  const id = await stored({ userId: null, to, subject: "Your sign-in code", body: `Your code is ${HIDDEN}`, optional: 0 });
  assert.deepEqual(await resend(id), { ok: false, error: PRIVATE });
  assert.equal(await queuedTo(to), 0);
});

test("a refusal writes no resend entry to the admin log", async () => {
  const before = await resentLogged();
  const to = "opt-log@example.test";
  const id = await stored({ userId: null, to, subject: "News", body: "What's new", optional: 1 });
  await resend(id);
  assert.equal(await resentLogged(), before);
});
