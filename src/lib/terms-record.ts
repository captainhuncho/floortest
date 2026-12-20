import "server-only";
import crypto from "node:crypto";
import { now, q, type Queryable } from "./db";
import { switchOn, termsCopiesSince } from "./switches";

/**
 * Terms acceptance records (Research brief, owner 15 Nov). The Terms people accept is the exact text the Terms page
 * shows: its title, date and every section, read from the page itself, so the record can never drift from the page.
 * Each version's text is archived once, keyed by its hash, the first time it is seen (the first request after it
 * ships). A tick is stored against the account, or against the confirmed email of a sender without one.
 */
export type CurrentTerms = { version: string; hash: string; body: string };

type Section = [string, string[]];

/** The Terms page as plain text: title, date, then each heading and its paragraphs. */
export function termsBody(title: string, updated: string, sections: Section[]) {
  const parts = [title, `Last updated ${updated}`];
  for (const [heading, paras] of sections) parts.push("", heading, ...paras);
  return parts.join("\n");
}

export const termsHash = (body: string) => crypto.createHash("sha256").update(body, "utf8").digest("hex");

/** Hashes this process has already archived, so a page load costs no write once a version is stored. */
const archived = new Set<string>();

/** How long one server keeps the Terms it read: the page can change with the "sharing" switch, so not for good. */
export const TERMS_CACHE_MS = 60_000;
let cached: { at: number; terms: CurrentTerms } | undefined;

/**
 * The Terms in force now, archived the first time this exact text is seen. Read from the page, at most once a minute
 * per server (every desk request asks). The text includes the sharing wording when the "sharing" switch is on, so
 * flipping that switch is a change to the Terms people agreed to and asks everyone again: deliberate (Safety S3, 15 Nov).
 */
export async function currentTerms(): Promise<CurrentTerms> {
  if (cached && Date.now() - cached.at < TERMS_CACHE_MS) return cached.terms;
  try {
    const terms = await termsSource.read();
    cached = { at: Date.now(), terms };
    return terms;
  } catch (e) {
    // A failed read or archive serves the last good text (Safety, 15 Nov), and tries again on the next request.
    if (!cached) throw e;
    console.error("[terms] couldn't read the Terms; using the last good copy", e);
    // Served stale for another minute, so an outage doesn't re-read the page on every request (Safety, 15 Nov).
    cached = { at: Date.now(), terms: cached.terms };
    return cached.terms;
  }
}

/**
 * The Terms, or null when they can't be read at all (no copy yet on this server). Nobody gets in without agreeing
 * (owner, 15 Nov): callers treat null as "not agreed" (deskNeedsTerms, the accept page, the send route).
 */
export async function currentTermsOrNull(): Promise<CurrentTerms | null> {
  try {
    return await currentTerms();
  } catch (e) {
    console.error("[terms] couldn't read the Terms", e);
    return null;
  }
}

/** Forget the cached Terms (tests). */
export const forgetTerms = () => {
  cached = undefined;
};

/** Where the Terms are read from; tests swap `read` to make one read fail. */
export const termsSource = { read: readTerms };

async function readTerms(): Promise<CurrentTerms> {
  const { default: Terms } = await import("@/app/terms/page");
  const page = (await Terms()) as { props: { title: string; updated?: string; sections: Section[] } };
  const { title, updated = "", sections } = page.props;
  const body = termsBody(title, updated, sections);
  const terms = { version: updated, hash: termsHash(body), body };
  await archiveTerms(terms);
  return terms;
}

/**
 * Stores this exact text once. The text was read: a failed archive write (a database blip) mustn't lock everyone out.
 * Logged, and tried again on the next read; a tick can't be stored until it lands, because acceptances point at the
 * archived text (Safety, 15 Nov). True once it is stored.
 */
export async function archiveTerms(terms: CurrentTerms): Promise<boolean> {
  if (archived.has(terms.hash)) return true;
  try {
    await q.run("INSERT INTO terms_versions (hash, version, body, created_at) VALUES (?,?,?,?) ON CONFLICT (hash) DO NOTHING", terms.hash, terms.version, terms.body, now());
    archived.add(terms.hash);
    return true;
  } catch (e) {
    console.error("[terms] couldn't archive this Terms text; will retry", e);
    return false;
  }
}

export type Acceptance = { id: number; email: string; version: string; hash: string; name: string; accepted_at: number; pdf_sent_at: number | null };

const COLS = "id, email, version, hash, name, accepted_at, pdf_sent_at";

/** The latest acceptance by this account or sender email, if any. */
export async function latestAcceptance(who: { userId: number } | { email: string }, db: Queryable = q) {
  return "userId" in who
    ? db.get<Acceptance>(`SELECT ${COLS} FROM terms_acceptances WHERE user_id = ? ORDER BY accepted_at DESC, id DESC LIMIT 1`, who.userId)
    : db.get<Acceptance>(`SELECT ${COLS} FROM terms_acceptances WHERE kind = 'sender' AND email = ? ORDER BY accepted_at DESC, id DESC LIMIT 1`, who.email);
}

/**
 * Their acceptance of this exact text, if they ever ticked it (owner, 12 Dec: any past tick of the Terms in force
 * counts, even when they ticked other text after it). The newest such row.
 */
export async function acceptanceOf(who: { userId: number } | { email: string }, hash: string, db: Queryable = q) {
  return "userId" in who
    ? db.get<Acceptance>(`SELECT ${COLS} FROM terms_acceptances WHERE user_id = ? AND hash = ? ORDER BY accepted_at DESC, id DESC LIMIT 1`, who.userId, hash)
    : db.get<Acceptance>(`SELECT ${COLS} FROM terms_acceptances WHERE kind = 'sender' AND email = ? AND hash = ? ORDER BY accepted_at DESC, id DESC LIMIT 1`, who.email, hash);
}

/**
 * True when they must tick. Someone who never accepted any Terms always must, and accepts the text in force. Someone
 * who accepted some version is asked again only while the "terms_reaccept" switch is on (owner, 12 Dec: changed Terms
 * aren't pushed to people until he says), and then only if they never ticked this exact text: compared by hash, so
 * any change to the wording counts even if the date wasn't moved, and text ticked before, then other text, then this
 * again, isn't asked.
 */
export async function needsTermsTick(who: { userId: number } | { email: string }, terms?: CurrentTerms) {
  const t = terms ?? (await currentTerms());
  if (await acceptanceOf(who, t.hash)) return false;
  if (!(await latestAcceptance(who))) return true;
  return switchOn("terms_reaccept");
}

/**
 * Whether this person must accept the Terms before using anything: never in an admin's view of someone's desk.
 * Nobody gets in without agreeing (owner, 15 Nov): when the Terms can't be read at all, that counts as not accepted,
 * so the desk, its API and the app wait until they can be read again.
 */
export async function deskNeedsTerms(viewing: boolean, userId: number) {
  if (viewing) return false;
  const terms = await currentTermsOrNull();
  return !terms || (await needsTermsTick({ userId }, terms));
}

/** What a refused API call answers when the person hasn't accepted the current Terms (or they can't be read). */
export const TERMS_NEEDED_ERROR = "Accept the Terms to continue.";

/**
 * Records a tick for the current Terms. An account's row also keeps the person's email, so it still proves the
 * acceptance after the account is deleted (kept 6 years, lib/retention.ts). Returns the row (the earlier one when they
 * already accepted this text) and whether it was added now. Runs under a lock on the person, so a double submit or two sends at once record one tick and
 * send one copy (Safety, 15 Nov). Pass `db` to run inside the caller's transaction (sign-up).
 */
export async function recordAcceptance(who: { userId: number; email: string } | { email: string }, name: string, terms?: CurrentTerms, db?: Queryable) {
  const t = terms ?? (await currentTerms());
  return db ? recordLocked(who, name, t, db) : q.tx((tx) => recordLocked(who, name, t, tx));
}

async function recordLocked(who: { userId: number; email: string } | { email: string }, name: string, t: CurrentTerms, db: Queryable) {
  const account = "userId" in who;
  await db.get("SELECT pg_advisory_xact_lock(hashtext(?))", account ? `terms:user:${who.userId}` : `terms:sender:${who.email}`);
  // Ticking text they have already accepted adds nothing (no row, no copy), even with other text ticked in between:
  // a resubmitted form can't grow the table or send copy after copy (Safety M3), and that tick already proves it.
  const prior = await acceptanceOf(account ? { userId: who.userId } : { email: who.email }, t.hash, db);
  if (prior) return { row: prior, added: false };
  const row = (await db.get<Acceptance>(
    `INSERT INTO terms_acceptances (kind, user_id, email, version, hash, name, accepted_at) VALUES (?,?,?,?,?,?,?) RETURNING ${COLS}`,
    account ? "account" : "sender",
    account ? who.userId : null,
    who.email,
    t.version,
    t.hash,
    name.slice(0, 200),
    now(),
  ))!;
  return { row, added: true };
}

/**
 * For a sender's send form: whether they must tick, whether it's because the Terms changed since their last tick
 * (`termsUpdated`, so the form can say "Updated {date}"), and the version and hash to send back with the tick.
 */
export async function senderTermsState(email: string) {
  const terms = await currentTerms();
  const termsNeeded = await needsTermsTick({ email }, terms);
  // Whether the send form may say the receiver can share their track: only to someone who accepted this exact text, or
  // who ticks it now (owner, 12 Dec: an earlier acceptance doesn't agree to wording added since).
  const sharingAgreed = termsNeeded || !!(await acceptanceOf({ email }, terms.hash));
  return { termsNeeded, sharingAgreed, termsUpdated: termsNeeded && !!(await latestAcceptance({ email })), termsVersion: terms.version, termsHash: terms.hash };
}

/**
 * Whether this sender (their account, or their email without one) accepted the exact Terms in force now. A track is
 * stored as shareable only then (owner, 12 Dec: someone who accepted earlier Terms isn't asked again, so hasn't agreed
 * to sharing wording added since). Read when the upload finishes, so a change of Terms during the upload counts.
 */
export async function agreesToCurrentTerms(who: { userId: number } | { email: string }, db: Queryable = q) {
  const terms = await currentTermsOrNull();
  return !!terms && !!(await acceptanceOf(who, terms.hash, db));
}

/** The archived text a stored acceptance points at (for the PDF and for disputes). */
export const archivedTerms = (hash: string) => q.get<{ version: string; body: string }>("SELECT version, body FROM terms_versions WHERE hash = ?", hash);

/**
 * Whether the stamped copy of an acceptance made at this time may be emailed: "Email Terms copies" is on, and they
 * accepted after it was turned on. Turning it on sends nothing for earlier ticks by itself; those stay marked as not
 * sent, so who gets one can be decided later.
 */
export async function termsCopyDue(acceptedAt: number) {
  const since = await termsCopiesSince();
  return since !== null && Number(acceptedAt) >= since;
}

/**
 * The stamped PDF to attach to a sender's "Delivered" email: their latest acceptance, if its copy hasn't gone out yet
 * (so once per Terms version). The email that sends it claims it first (lib/mail.ts termsAttachment), so two emails at
 * once attach it once, and leaves it off while copies are off or weren't on yet when they accepted.
 */
export async function pendingTermsPdf(email: string, db: Queryable = q) {
  const last = await latestAcceptance({ email }, db);
  return last && last.pdf_sent_at === null ? { acceptanceId: last.id, email } : undefined;
}
