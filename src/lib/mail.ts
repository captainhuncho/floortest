import { after } from "next/server";
import { cleanText, oneLine } from "./clean-text";
import "server-only";
import { unsubToken, type UnsubKind } from "./unsubscribe";
import crypto from "node:crypto";
import { now, q, type Queryable } from "./db";
import { normalEmail } from "./email-normal";
import { CODE_EMAIL_TTL_MS } from "./code-mail";
import { env, isPreview } from "./env";
import { recordIncident } from "./incidents";
import { emailHtml } from "./email-html";
import { MAIL_LIMITS, MAIL_RESERVED_SHARE, MAIL_WARN_AT } from "./mail-quota";

export const APP_URL = env.appUrl;

export type Audience = "sender" | "receiver" | "support";

/** What an address in someone's own text becomes in our emails. The wording is the owner's (18 Dec). */
export const LINK_REMOVED = "link removed";

/**
 * A desk's, person's or callout's name in an invitation, a share email, a reply or a stems request: only a full web
 * address (anything:// or www) becomes "link removed"; a name like "Label.co" stays as typed (owner, 19 Dec). It counts
 * with a letter, digit or underscore stuck to its front too, since a mail app may still link the rest. "Awww..." isn't
 * an address.
 */
export const noFullLinks = (s: string) => s.replace(/(?:[a-z][a-z0-9+.-]{0,20}:\/\/|www\.(?!\.))\S+/gi, LINK_REMOVED);

/**
 * The name an email to someone starts with: their first name, or the first word of their name. "there" when that is
 * empty or holds a full web address, or a bare domain too unless the email address it goes to is confirmed
 * (`email_verified_at`). Pass null when it goes to an address nobody has confirmed yet.
 */
export function greetName(u: { name: string; first_name?: string | null; email_verified_at: number | null }) {
  const who = oneLine(u.first_name?.trim() || u.name.trim().split(/\s+/)[0]);
  const clean = u.email_verified_at ? noFullLinks(who) : noLinks(who);
  return who && clean === who ? who : "there";
}

/**
 * Text a sender typed (their name, a title), as it shows in our emails: web links and bare domains become
 * "link removed".
 */
export function noLinks(s: string, max = 200) {
  return noFullLinks(s)
    .replace(/\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|io|co|app|ly|me|xyz|info|biz|link|click|top|site|online|ru|cn|tk|gq|ml|ga|cf)\b\S*/gi, LINK_REMOVED)
    .slice(0, max);
}

/** Stands in for a sign-in code or private link in the stored copy of an email. */
export const HIDDEN = "•••••• (hidden)";

/**
 * `reserved`: an account email (sign-in code, password reset, email check, email change) or a security notice (password,
 * two-step, passkey or Google sign-in changed, new sign-in, account deleted). Only these may use the part of
 * the day's send limit kept back (MAIL_RESERVED_SHARE), so receipts and notifications can never starve them.
 * `expires`: worthless by tomorrow (a 10-minute code). Past the day's shared part it's dropped, not held for midnight.
 * `outsideLinks`: staff wrote the whole email (an announcement), so addresses outside our own site are links in it too.
 * `details`: receipt lines ([label, value]) for the designed version only (src/lib/email-html.ts); the text is unchanged.
 */
export type Details = [string, string][];
/** Attach the stamped PDF of the Terms this acceptance points at (built when the email goes out, never stored). */
type TermsPdf = { acceptanceId: number; email: string };
type MailOpts = { userId: number | null; to: string; subject: string; body: string; audience?: Audience; unsubscribe?: UnsubKind; secrets?: (string | null | undefined)[]; reserved?: boolean; expires?: boolean; outsideLinks?: boolean; details?: Details; termsPdf?: TermsPdf };
type Payload = { to: string; subject: string; body: string; unsub: string | null; expires?: boolean; outsideLinks?: boolean; details?: Details; termsPdf?: TermsPdf };

/*
 * The outbox is also the send queue (Codex review, phase B item 4; 24 Oct). Every email is written to `outbox` before
 * it is sent: the stored copy with codes and private links HIDDEN (`subject`, `body`, read by ops and on Settings →
 * Notifications), and the real text sealed with a key from APP_SECRET (`payload`), which is erased as soon as the email
 * has gone or given up. Each row carries its own Resend idempotency key, so a crash between Resend accepting it and us
 * recording that can't send it twice (Resend keeps keys 24 hours; retries end well inside that).
 *
 *   sendMail       one attempt now, result returned (sign-in codes, and callers that decide themselves what to do next)
 *   sendMailLater  queued now, sent after the response, retried by `drainOutbox` with back-off if it fails
 *   queueMail      the same queue inside the caller's transaction, so the email exists only if the change it reports does
 *
 * The scheduled emails (digests, reminders, expiry warnings) are queued with the change that marks them sent and left to
 * the queue (backend audit, Batch B, 28 Oct): a timeout is then retried under the same key instead of becoming a second
 * email. `/api/cron/mail` drains the queue every 15 minutes; the nightly clean-up drains it too, as a backstop.
 */
const MAX_ATTEMPTS = 5;
const BACKOFF_MS = [60_000, 5 * 60_000, 15 * 60_000, 60 * 60_000];
/** A send that started but never recorded its result (a crash) is tried again after this; the idempotency key stops a repeat. */
const STALE_SEND_MS = 2 * 60_000;

const outboxKey = () => crypto.createHash("sha256").update(`floortest-outbox:${env.secret}`).digest();
function seal(plain: string) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", outboxKey(), iv);
  const body = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return [iv, c.getAuthTag(), body].map((b) => b.toString("base64url")).join(".");
}
function unseal(sealed: string) {
  const [iv, tag, body] = sealed.split(".").map((p) => Buffer.from(p, "base64url"));
  const d = crypto.createDecipheriv("aes-256-gcm", outboxKey(), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(body), d.final()]).toString("utf8");
}

/**
 * Writes the email to the outbox, ready to send; returns its id. With `db`, inside the caller's transaction.
 * `secrets`: sign-in codes, tokens and private links in this email. The email goes out with them; the stored copy and
 * any failure incident show them as HIDDEN, so reading the Email log never hands anyone a way into an account or receipt.
 */
export async function queueMail(raw: MailOpts, db: Queryable = q, { holdMs = 0 }: { holdMs?: number } = {}): Promise<number> {
  // A subject is one line of plain text.
  const opts = { ...raw, subject: cleanText(raw.subject.replace(/[\r\n]+/g, " "), 300) };
  // Optional emails carry a one-click unsubscribe (header for Gmail/Yahoo, plus a link in the text). Its token is a
  // private link too: the sent email carries it (from the sealed payload), the stored copy shows it HIDDEN.
  const unsub = opts.unsubscribe && opts.userId ? unsubToken(opts.userId, opts.unsubscribe, opts.to) : null;
  const secrets = [...(opts.secrets ?? []), unsub].filter((s): s is string => !!s && s.length >= 4);
  const hide = (s: string) => secrets.reduce((out, x) => out.split(x).join(HIDDEN), s);
  const body = unsub ? `${opts.body}\n\n—\nStop these emails: ${APP_URL}/unsubscribe/${unsub}` : opts.body;
  const payload: Payload = { to: opts.to, subject: opts.subject, body, unsub, ...(opts.expires ? { expires: true } : {}), ...(opts.outsideLinks ? { outsideLinks: true } : {}), ...(opts.details?.length ? { details: opts.details } : {}), ...(opts.termsPdf ? { termsPdf: opts.termsPdf } : {}) };
  const at = now();
  const row = await db.get<{ id: number }>(
    `INSERT INTO outbox (user_id, to_email, subject, body, status, audience, created_at, payload, idem_key, attempts, next_at, optional, reserved)
     VALUES (?,?,?,?,'queued',?,?,?,?,0,?,?,?) RETURNING id`,
    opts.userId,
    opts.to,
    hide(opts.subject),
    hide(body),
    opts.audience ?? "sender",
    at,
    seal(JSON.stringify(payload)),
    crypto.randomUUID(),
    at + holdMs,
    opts.unsubscribe ? 1 : 0,
    opts.reserved ? 1 : 0,
  );
  return row!.id;
}

/** One attempt now; the result is returned and nothing is retried (the caller decides). */
export async function sendMail(opts: MailOpts) {
  return deliver(await queueMail(opts), { retry: false });
}

/**
 * Queued now, sent after the response has gone back, so a slow or failing email service never makes someone wait.
 * Retried by the worker if it fails or if the server stops before sending.
 */
export async function sendMailLater(opts: MailOpts) {
  deliverLater(await queueMail(opts));
}

/** Ops sends with Undo (ops server design §2, owner 1 Nov): how long such an email waits on the server before it goes. */
export const SEND_HOLD_MS = 8_000;
/** How long past the hold this process waits before sending: a timer can fire a little early, and a claim made before next_at matches nothing, which would leave the email to the mail job (up to 15 minutes). */
export const SEND_GRACE_MS = 500;

/**
 * Queued to go SEND_HOLD_MS from now, then sent after the response. Every send path claims only queued rows whose next_at
 * has come, so until then cancelHeldMail stops it, even if the tab is closed; if the server stops first, the mail job
 * sends it on its next run. A failure is retried like any queued email and shows in the Email log. Returns the outbox id.
 * `onSent` gets the delivery status once this process has tried it (not when cancelled, nor when the mail job sends it
 * after a restart).
 */
export async function sendMailHeld(
  opts: MailOpts,
  { holdMs = SEND_HOLD_MS, onSent }: { holdMs?: number; onSent?: (status: string) => Promise<unknown> } = {},
): Promise<number> {
  const id = await queueMail(opts, q, { holdMs });
  afterResponse(async () => {
    await new Promise((done) => setTimeout(done, holdMs + SEND_GRACE_MS));
    const status = await deliver(id);
    if (onSent && status !== "cancelled") await onSent(status);
  });
  return id;
}

/**
 * Stops held emails that were never tried (queued, no attempt yet); returns how many it stopped. A row queued again
 * after a failed try (retry backoff, daily cap) may have reached the person anyway (the provider can accept it and
 * still time out), so it can't be taken back. Pass `db` to cancel inside the transaction that undoes the action.
 */
export async function cancelHeldMail(ids: number[], db: Queryable = q): Promise<number> {
  if (!ids.length) return 0;
  const r = await db.run(
    `UPDATE outbox SET status = 'cancelled', payload = NULL, next_at = NULL WHERE id IN (${ids.map(() => "?").join(",")}) AND status = 'queued' AND attempts = 0`,
    ...ids,
  );
  return r.changes;
}

/**
 * Runs `task` after the response has gone back (or straight away, not waited for, outside a request). Errors are logged.
 * Public forms that email an address only if it belongs to someone use it for the whole lookup and send, so the answer
 * takes the same time either way and can't tell a visitor whose address it is.
 */
export function afterResponse(task: () => Promise<unknown>, label = "[mail] send failed; the queue will retry") {
  const run = () => task().then(() => undefined, (e) => console.error(label, e));
  try {
    after(run);
  } catch {
    void run();
  }
}

/** Sends a queued email after the response (or straight away outside a request). */
export function deliverLater(id: number) {
  afterResponse(() => deliver(id));
}

const startOfDay = (at: number) => {
  const d = new Date(at);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
};

/**
 * Resend stops sending for the day at the plan's cap (MAIL_DAILY_LIMIT). The last MAIL_RESERVED_SHARE of it (30% by
 * default) is kept for account emails (sign-in codes, resets, email checks): every other email (receipts, notifications,
 * digests) waits until after midnight UTC once the rest is used. Optional emails (the ones with an unsubscribe link) stop
 * at MAIL_WARN_AT if that comes first.
 */
/**
 * Test copies only: with no Resend key, an email that would only be logged is also handed to MAIL_SINK_URL (the end-to-end
 * tests' fake inbox, e2e/fake-mail.mjs), so a test can read a code it was sent. Never in a production build, and never
 * when a real key is set; the status stays "logged" either way.
 */
const MAIL_SINK = process.env.NODE_ENV !== "production" && !env.email.resendKey ? loopbackOnly(process.env.MAIL_SINK_URL) : "";
/** The sink must be on this machine (http://127.0.0.1, localhost or [::1]); any other address is ignored. */
function loopbackOnly(raw: string | undefined) {
  try {
    const u = new URL((raw ?? "").trim());
    return u.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname) ? u.href : "";
  } catch {
    return "";
  }
}
async function sinkMail(to: string, subject: string, body: string) {
  await fetch(MAIL_SINK, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ to, subject, body }), signal: AbortSignal.timeout(2_000) }).catch(() => {});
}

async function overSharedPart(at: number, optional: boolean) {
  const share = optional ? Math.min(MAIL_WARN_AT, 1 - MAIL_RESERVED_SHARE) : 1 - MAIL_RESERVED_SHARE;
  const today = await q.count("SELECT COUNT(*) AS n FROM outbox WHERE status = 'sent' AND last_attempt_at >= ?", startOfDay(at));
  return today >= MAIL_LIMITS.day * share;
}

/** Tells ops once a day that emails are being held because the block list can't be read. */
async function reportBlockCheckDown(at: number) {
  const day = new Date(startOfDay(at)).toISOString().slice(0, 10);
  const first = await q
    .get(
      `INSERT INTO app_state (key, value, updated_at) VALUES ('mail_blockcheck_day', ?, ?)
       ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at WHERE app_state.value <> excluded.value RETURNING key`,
      day,
      at,
    )
    .catch(() => true);
  if (first)
    await recordIncident(
      "email_failed",
      "Emails are being held: the block list can't be read",
      "Each email is retried as usual and closed as failed after its last try; codes that expire are dropped. Check the email_suppressions table and its permissions.",
    );
}

/** One notice a day that optional email is being held back. */
async function reportDeferred(at: number) {
  const day = new Date(startOfDay(at)).toISOString().slice(0, 10);
  const first = await q.get(
    `INSERT INTO app_state (key, value, updated_at) VALUES ('mail_deferred_day', ?, ?)
     ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at WHERE app_state.value <> excluded.value RETURNING key`,
    day,
    at,
  );
  if (first)
    await recordIncident(
      "email_failed",
      `Emails are waiting until tomorrow: the daily send limit (${MAIL_LIMITS.day}) is used up to the part kept for sign-in codes and resets`,
      `Receipts, notifications and digests wait for midnight UTC; sign-in codes, resets and email checks still go (the last ${Math.round(MAIL_RESERVED_SHARE * 100)}% of the day, MAIL_RESERVED_SHARE). Raise MAIL_DAILY_LIMIT after upgrading the Resend plan.`,
    );
}

/** Sends one queued email if it's due and nobody else is sending it. Returns its status. */
export async function deliver(id: number, { retry = true } = {}): Promise<string> {
  const at = now();
  // A send that crashed is picked up again only while it has attempts left; drainOutbox closes the rest.
  const row = await q.get<{ user_id: number | null; payload: string; idem_key: string; attempts: number; subject: string; optional: number; reserved: number; created_at: number }>(
    `UPDATE outbox SET status = 'sending', attempts = attempts + 1, last_attempt_at = ?
     WHERE id = ? AND payload IS NOT NULL AND ((status = 'queued' AND next_at <= ?) OR (status = 'sending' AND last_attempt_at < ? AND attempts < ?))
     RETURNING user_id, payload, idem_key, attempts, subject, optional, reserved, created_at`,
    at,
    id,
    at,
    at - STALE_SEND_MS,
    MAX_ATTEMPTS,
  );
  if (!row) return (await q.get<{ status: string }>("SELECT status FROM outbox WHERE id = ?", id))?.status ?? "missing";
  let p: Payload;
  try {
    p = JSON.parse(unseal(row.payload)) as Payload;
  } catch (e) {
    // Sealed with another APP_SECRET, or damaged: it can never be sent, so it mustn't hold up the queue.
    await q.run("UPDATE outbox SET status = 'failed (unreadable)', payload = NULL, next_at = NULL WHERE id = ?", id);
    await recordIncident("email_failed", "A queued email couldn't be read (was APP_SECRET changed?) and was dropped", `${row.subject}\n${e instanceof Error ? e.message : String(e)}`);
    return "failed (unreadable)";
  }
  // A code is never sent after it stopped working, however it got here (a retry after a network failure, or a send
  // picked up again after a crash or a failed drop): past its lifetime it's dropped unsent (Safety review of #464).
  if (p.expires && at - Number(row.created_at) > CODE_EMAIL_TTL_MS) {
    await q.run("UPDATE outbox SET status = 'dropped (expired)', payload = NULL, next_at = NULL WHERE id = ?", id);
    return "dropped (expired)";
  }
  let to = p.to;
  let subject = p.subject;
  let status = "logged";
  let providerId: string | null = null;
  // An address that bounced for good gets nothing more; one that reported us as spam still gets what it asks for
  // (sign-in codes, resets) but no optional email. Admin → Emails can lift either.
  // Matched in the form the block list stores. If the list can't be read, nothing goes out to an address that may be
  // blocked (fail closed; Safety reviews of #458 and #464): the attempt counts as a failed one, so the usual retries and
  // MAX_ATTEMPTS bound it and the last one raises an incident; ops are told once a day while the check is down; and a
  // code that expires is dropped rather than held (the person can ask for another).
  let block: { reason: string } | undefined;
  let blockCheckDown = false;
  try {
    block = await q.get<{ reason: string }>("SELECT reason FROM email_suppressions WHERE email = ?", normalEmail(p.to));
  } catch (e) {
    // Code and message only: the error can carry the query's values, which include the recipient's address.
    console.error("[mail] block list check failed", (e as { code?: string })?.code ?? "", String((e as Error)?.message ?? "").slice(0, 200));
    blockCheckDown = true;
    await reportBlockCheckDown(at);
    if (p.expires) {
      // Not swallowed: if this write fails, the error surfaces and the row stays 'sending'. If the send is picked up again
      // later, the lifetime check above drops it unsent once it's past CODE_EMAIL_TTL_MS.
      await q.run("UPDATE outbox SET status = 'dropped (block check failed)', payload = NULL, next_at = NULL WHERE id = ?", id);
      return "dropped (block check failed)";
    }
  }
  const suppressed = block && (block.reason === "bounced" || row.optional) ? block : undefined;
  // Staging (Vercel previews) never emails real people: everything goes to STAGING_EMAIL_TO, or nowhere.
  const stagingTo = isPreview ? (process.env.STAGING_EMAIL_TO ?? "").trim() : "";
  if (isPreview) {
    subject = `[Staging → ${p.to}] ${subject}`;
    to = stagingTo || p.to;
    if (!stagingTo) status = "logged (staging)";
  }
  const willSend = !suppressed && !blockCheckDown && !!env.email.resendKey && !(isPreview && !stagingTo);
  if (willSend && !row.reserved && (await overSharedPart(at, !!row.optional))) {
    if (p.expires) {
      // A code that would arrive after it stopped working: drop it now, so nothing dead goes out tomorrow.
      await q.run("UPDATE outbox SET status = 'dropped (daily limit)', payload = NULL, next_at = NULL WHERE id = ?", id);
      await reportDeferred(at);
      return "dropped (daily limit)";
    }
    // Waiting isn't a failed attempt: it goes back as it was, due just after midnight UTC.
    await q.run("UPDATE outbox SET status = 'queued', attempts = attempts - 1, next_at = ? WHERE id = ?", startOfDay(at) + 86_400_000 + 5 * 60_000, id);
    await reportDeferred(at);
    return "queued (daily limit)";
  }
  if (suppressed) status = `skipped (${suppressed.reason} before)`;
  else if (blockCheckDown) status = "failed (block check)";
  else if (!willSend && MAIL_SINK) await sinkMail(to, subject, p.body);
  else if (willSend) {
    try {
      const attachments = p.termsPdf ? await termsAttachment(p.termsPdf, to, id) : [];
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${env.email.resendKey}`, "Content-Type": "application/json", "Idempotency-Key": `outbox-${row.idem_key}` },
        body: JSON.stringify({
          from: env.email.from,
          to,
          subject,
          text: p.body,
          html: emailHtml(p.subject, p.body, { optional: !!row.optional, reserved: !!row.reserved, outsideLinks: !!p.outsideLinks }, p.details),
          ...(env.email.replyTo ? { reply_to: env.email.replyTo } : {}),
          ...(attachments.length ? { attachments } : {}),
          ...(p.unsub
            ? { headers: { "List-Unsubscribe": `<${APP_URL}/api/unsubscribe/${p.unsub}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } }
            : {}),
        }),
        signal: AbortSignal.timeout(5_000),
      });
      status = res.ok ? "sent" : `failed (${res.status})`;
      if (res.ok) {
        providerId = ((await res.json().catch(() => ({}))) as { id?: string }).id ?? null;
        // The copy counts as sent only once the email is accepted, so a failed try sends it again on the retry (Safety M1).
        if (attachments.length && p.termsPdf) await q.run("UPDATE terms_acceptances SET pdf_sent_at = ? WHERE id = ? AND pdf_outbox_id = ? AND pdf_sent_at IS NULL", now(), p.termsPdf.acceptanceId, id);
      } else console.error("[mail] Resend rejected", res.status, await res.text().catch(() => ""));
    } catch (e) {
      status = "failed (network)";
      console.error("[mail] delivery failed", e);
    }
  }
  if (status.startsWith("failed") && retry && row.attempts < MAX_ATTEMPTS) {
    await q.run("UPDATE outbox SET status = 'queued', next_at = ? WHERE id = ?", at + BACKOFF_MS[row.attempts - 1], id);
    return "queued (retrying)";
  }
  // A copy claimed by an email that finally failed is let go, so the person's next email can carry it.
  if (status.startsWith("failed") && p.termsPdf) await releaseTermsCopy(id);
  // Final: the sealed text goes, only the hidden copy stays.
  await q.run("UPDATE outbox SET status = ?, provider_id = ?, payload = NULL, next_at = NULL WHERE id = ?", status, providerId, id);
  if (status.startsWith("failed")) await recordIncident("email_failed", `Email to ${p.to.replace(/^(.{2}).*@/, "$1…@")} ${status}`, row.subject);
  return status;
}

/**
 * Sends what's due in the queue (new, retries, sends a crash interrupted). Called by the mail job every 15 minutes and by
 * the cleanup jobs. One email that throws never stops the rest; `until` (a Date.now() deadline) stops starting new sends.
 */
export async function drainOutbox(limit = 50, { until = Infinity } = {}) {
  const at = now();
  // A send that crashed on its last attempt has none left: closed and reported instead of tried a sixth time.
  const stuck = await q.all<{ subject: string }>(
    `UPDATE outbox SET status = 'failed (stuck)', payload = NULL, next_at = NULL
     WHERE status = 'sending' AND payload IS NOT NULL AND last_attempt_at < ? AND attempts >= ? RETURNING subject`,
    at - STALE_SEND_MS,
    MAX_ATTEMPTS,
  );
  for (const s of stuck) await recordIncident("email_failed", "An email was stuck mid-send after every attempt and was closed", s.subject);
  const due = await q.all<{ id: number }>(
    `SELECT id FROM outbox WHERE payload IS NOT NULL AND ((status = 'queued' AND next_at <= ?) OR (status = 'sending' AND last_attempt_at < ? AND attempts < ?))
     ORDER BY id LIMIT ?`,
    at,
    at - STALE_SEND_MS,
    MAX_ATTEMPTS,
    limit,
  );
  let sent = 0;
  let errors = 0;
  for (const { id } of due) {
    if (Date.now() >= until) break;
    try {
      if ((await deliver(id)) === "sent") sent++;
    } catch (e) {
      errors++;
      console.error("[mail] couldn't deliver outbox email", id, e);
    }
  }
  return { due: due.length, sent, ...(stuck.length ? { stuck: stuck.length } : {}), ...(errors ? { errors } : {}) };
}

/**
 * The stamped Terms PDF as a Resend attachment, or none: if the acceptance or its archived text is gone, if its copy has
 * already gone out, if another email holds it, if the acceptance isn't this recipient's (Safety S5), or while "Email
 * Terms copies" is off (an email queued before that goes without it, and the copy stays marked as not sent). The copy is
 * claimed for this one outbox email in a single UPDATE (Safety, 15 Nov), so two emails sent at once can't both carry it;
 * this email's retries keep the claim and carry it again. The PDF is the same bytes each time, so a retry's body matches
 * the first try's for Resend's idempotency key. It is marked sent once the email is accepted (deliver) and let go if the
 * email finally fails. A PDF that can't be built never holds the email back.
 */
export async function termsAttachment(t: TermsPdf, to: string, outboxId: number) {
  try {
    const { acceptedTermsPdf } = await import("./terms-pdf");
    const { termsCopyDue } = await import("./terms-record");
    const a = await q.get<{ id: number; email: string; version: string; hash: string; name: string; accepted_at: number; pdf_sent_at: number | null }>(
      `UPDATE terms_acceptances SET pdf_outbox_id = ?
       WHERE id = ? AND pdf_sent_at IS NULL AND (pdf_outbox_id IS NULL OR pdf_outbox_id = ?) AND lower(email) = lower(?)
       RETURNING id, email, version, hash, name, accepted_at, pdf_sent_at`,
      outboxId,
      t.acceptanceId,
      outboxId,
      to,
    );
    if (!a) return [];
    const pdf = (await termsCopyDue(a.accepted_at)) ? await acceptedTermsPdf(a, a.email) : null;
    if (!pdf) {
      await releaseTermsCopy(outboxId);
      return [];
    }
    return [{ filename: `FloorTest-Terms-${a.version.replace(/[^A-Za-z0-9]+/g, "-")}.pdf`, content: pdf.toString("base64") }];
  } catch (e) {
    console.error("[mail] Terms copy couldn't be built; sending without it", e);
    await releaseTermsCopy(outboxId).catch(() => {});
    return [];
  }
}

/** Lets go of a Terms copy this outbox email claimed but didn't send. */
const releaseTermsCopy = (outboxId: number) =>
  q.run("UPDATE terms_acceptances SET pdf_outbox_id = NULL WHERE pdf_outbox_id = ? AND pdf_sent_at IS NULL", outboxId);
