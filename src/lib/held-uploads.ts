import "server-only";
import { discardFiles } from "@/lib/deletion";
import { now, q, USER_COLUMNS, type User } from "./db";
import { BEING_SAVED, completeUpload, HELD_EXPIRED, heldCutoffs, IntakeError, trackForUpload, UploadHeld, type Analysis, type SubmissionMeta } from "./intake";
import { recordIncident, recordIncidentOnce } from "./incidents";
import { APP_URL, sendMailLater } from "./mail";
import { SCAN_REFUSED, wakeScanner } from "./scan";
import { chargeScanner, refundScanner, senderScope, type ScanCharge } from "./scan-budget";
import { completeStemUpload } from "./stems";
import { completeLibraryUpload, isLibraryMeta, libraryForUpload } from "./library";
import { receiptToken, receiptUrl } from "./receipt-token";

/**
 * Hold and scan (plan B10 option 3, owner 26 Oct). The virus scanner sleeps when idle; an upload (a track, or a stem
 * sent from a receipt) finished while it's asleep (or down) is held instead of refused, and this job, every 15 minutes
 * (`/api/cron/scan-held`), wakes the scanner once for the whole batch and finishes each held upload exactly as the
 * sender's own request would have.
 *
 *   clean             the track is made and the sender's "Delivered" email goes out (their receipt)
 *   flagged           the file is discarded; the sender is emailed that it couldn't be accepted
 *   refused           anything else that stops it (the desk closed or filled up meanwhile): discarded, sender emailed why
 *   still no scanner  stays held, however long the scanner is down (owner, 8 Dec: an upload is never refused because
 *                     the scanner is unavailable); the rest of the batch waits for the next run instead of each waiting
 *   can't be checked  the scanner is up but fails on this file: tried again next run, refused after HELD_MAX_TRIES
 *   budget spent      (src/lib/scan-budget.ts) stays held for the next day's budget; the scanner isn't woken for it
 *   held a day        (HELD_TTL, every reason but "scanner") the sender is told it wasn't sent, and the file is deleted
 *   30 days old       (HELD_SCANNER_MAX, from when the upload started: the backstop for a scanner hold) the same
 *
 * Nothing unscanned ever becomes a track: completeUpload runs the full check again, scan included.
 */
export const HELD_BATCH = 20;
/**
 * The cron function is stopped at 300 s (maxDuration), and a stopped run records nothing. The batch plans for 260 s,
 * starts no file with under 60 s left, and gives each scan only the time left minus 20 s to seal and save the track.
 */
export const HELD_BUDGET_MS = 260_000;
const HELD_MIN_LEFT_MS = 60_000;
const HELD_FINISH_MS = 20_000;
/** A held upload older than this is stuck (a normal one clears in the next 15-minute run): the admins are told. */
export const HELD_STUCK_MS = 60 * 60_000;
/** While uploads stay stuck, the alert repeats at most this often. */
const HELD_STUCK_ALERT_EVERY_MS = 6 * 60 * 60_000;

type Held = { id: string; receiver_id: number; file_key: string; meta: string; held_analysis: string | null; held_at: number };
type StemMeta = { kind?: string; trackId?: number; name?: string };

/**
 * What a held upload is, for finishing it and for telling its sender: a track (its details are in the upload) or a
 * stem for a track already on a desk (the sender's email comes from that track; they send stems from its receipt).
 */
async function describe(up: Held, receiver: Pick<User, "handle">) {
  const meta = JSON.parse(up.meta) as Partial<SubmissionMeta> & StemMeta;
  // Projects (src/lib/library.ts): the account's own upload; it hears about it, and uploads again from Projects.
  if (isLibraryMeta(meta))
    return { kind: "track" as const, library: true, meta, label: meta.title ?? "your track", email: meta.email, resend: `${APP_URL}/dashboard/projects`, token: null };
  if (meta.kind !== "stem")
    return { kind: "track" as const, meta, label: meta.title ?? "your track", email: meta.email, resend: `${APP_URL}/${receiver.handle}`, token: null };
  const t = await q.get<{ id: number; token_sealed: string | null; email: string | null }>(
    "SELECT t.id, t.token_sealed, s.email FROM tracks t LEFT JOIN senders s ON s.id = t.sender_id WHERE t.id = ?",
    meta.trackId ?? 0,
  );
  return { kind: "stem" as const, meta, label: meta.name ?? "your stem", email: t?.email ?? undefined, resend: t ? receiptUrl(t) : null, token: t ? receiptToken(t) : null };
}

/** The receipt link is a private link: the stored copy of the email hides it (src/lib/mail.ts). */
const mailSender = (receiver: Pick<User, "id">, d: Awaited<ReturnType<typeof describe>>, subject: string, body: string) =>
  d.email ? sendMailLater({ userId: receiver.id, to: d.email, subject, body, secrets: [d.token] }) : Promise.resolve();

async function drop(up: Held, reason: string) {
  await discardFiles([up.file_key], reason, { linkLive: true });
  await q.run("DELETE FROM uploads WHERE id = ?", up.id);
}

export async function scanHeldUploads(at = now(), { until = Date.now() + HELD_BUDGET_MS } = {}) {
  const out = { delivered: 0, refused: 0, gaveUp: 0, waiting: 0 };

  // Held for a day for a reason other than the scanner being unavailable (a spent budget, a file it couldn't check), or
  // a scanner hold whose upload started more than HELD_SCANNER_MAX ago: tell the sender and let the file go. A younger scanner hold
  // doesn't run out; it's rescanned below every run.
  const expired = await q.all<Held>(`SELECT id, receiver_id, file_key, meta, held_analysis, held_at FROM uploads WHERE ${HELD_EXPIRED} LIMIT ?`, ...heldCutoffs(at), HELD_BATCH);
  for (const up of expired) {
    const receiver = await q.get<User>(`SELECT ${USER_COLUMNS} FROM users WHERE id = ?`, up.receiver_id);
    const d = receiver ? await describe(up, receiver) : null;
    await drop(up, "held upload never scanned");
    if (receiver && d)
      await mailSender(
        receiver,
        d,
        "library" in d ? `Your track wasn't added to Projects: ${d.label}` : `Your ${d.kind} wasn't sent: ${d.label}`,
        "library" in d
          ? `We couldn't run the virus check on "${d.label}", so it wasn't added to Projects and the file has been deleted. Please upload it again: ${d.resend}`
          : `We couldn't run the virus check on "${d.label}" for ${receiver.name}, so it wasn't sent and the file has been deleted.${d.resend ? ` Please send it again: ${d.resend}` : ""}`,
      );
    await recordIncident("upload_failed", "A held upload was never scanned; its sender was told to send again", `receiver #${up.receiver_id}`, "held uploads");
    out.gaveUp++;
  }

  // Stuck: every run "succeeds" with the same uploads waiting (6 Dec: 9 Projects uploads for hours, found only by
  // asking). Tell the admins once, not every run.
  const stuck = await q.get<{ n: number; oldest: number | null }>("SELECT COUNT(*)::int AS n, MIN(held_at) AS oldest FROM uploads WHERE held_at < ?", at - HELD_STUCK_MS);
  if (Number(stuck?.n ?? 0) > 0) {
    // A spent daily budget holds uploads until tomorrow on purpose: said in the alert, so the admins can tell which it is.
    const spent = await q.all<{ scope: string }>("SELECT scope FROM scanner_budget WHERE day = ? AND spent_at IS NOT NULL", new Date(at).toISOString().slice(0, 10));
    const siteWide = spent.some((r) => r.scope === "all");
    const budgets = spent.filter((r) => r.scope !== "all").length;
    await recordIncidentOnce(
      "held_uploads_stuck",
      HELD_STUCK_ALERT_EVERY_MS,
      "upload_failed",
      `${stuck!.n} upload${Number(stuck!.n) === 1 ? " has" : "s have"} waited over an hour for the virus check`,
      `oldest held ${Math.round((at - Number(stuck!.oldest)) / 60_000)} min ago; ${
        siteWide
          ? "the site-wide daily scan budget is spent (every upload waits for tomorrow)"
          : budgets
            ? `${budgets} daily scan budget${budgets === 1 ? " is" : "s are"} spent today (uploads from those senders wait for tomorrow)`
            : "no daily scan budget is spent today"
      }; check the scanner and the held-uploads runs`,
      "held uploads",
    );
  }

  const due = await q.all<Held>(
    "SELECT id, receiver_id, file_key, meta, held_analysis, held_at FROM uploads WHERE held_at IS NOT NULL AND (claimed_at IS NULL OR claimed_at < ?) ORDER BY held_at LIMIT ?",
    at - 10 * 60_000,
    HELD_BATCH,
  );
  if (!due.length) return out;
  // Not enough of the run left to finish a file: wait for the next run rather than be cut off half-way.
  const left = () => until - Date.now();
  if (left() < HELD_MIN_LEFT_MS) {
    out.waiting = due.length;
    return out;
  }
  // One wake-up for the whole batch, sent just before the first file whose sender has budget left and charged to them,
  // so held files nobody may scan today never wake the scanner. Each check below still waits for it to be ready.
  let woken = false;
  // The wake-up's charge is handed back if no file in the run got an answer from the scanner (src/lib/scan-budget.ts).
  let wakeCharge: ScanCharge | null = null;
  let answered = false;
  for (const [i, up] of due.entries()) {
    if (left() < HELD_MIN_LEFT_MS) {
      out.waiting += due.length - i;
      break;
    }
    const receiver = await q.get<User>(`SELECT ${USER_COLUMNS} FROM users WHERE id = ?`, up.receiver_id);
    const d = receiver ? await describe(up, receiver) : null;
    if (!receiver || !d || (d.kind === "stem" && !d.token)) {
      await drop(up, "held upload for a removed account or track");
      out.refused++;
      continue;
    }
    if (!woken) {
      const charge = await chargeScanner(senderScope(d.email, receiver.id));
      if (!charge.ok && charge.scope === "all") {
        out.waiting += due.length - i;
        break;
      }
      if (!charge.ok) {
        out.waiting++;
        continue;
      }
      await wakeScanner();
      woken = true;
      wakeCharge = charge;
    }
    const analysis = JSON.parse(up.held_analysis ?? "null") as Analysis | null;
    try {
      // A scan that runs into the end of the run counts as "no scanner": the file stays held, it isn't refused.
      const scanDeadlineMs = left() - HELD_FINISH_MS;
      if (d.kind === "stem") await completeStemUpload(d.token!, up.id, { from: "batch", scanDeadlineMs });
      else if ("library" in d) await completeLibraryUpload(receiver, up.id, analysis ?? { duration: null, bpm: null, peaks: null }, { from: "batch", scanDeadlineMs });
      else await completeUpload(receiver, up.id, analysis ?? { duration: null, bpm: null, peaks: null }, { from: "batch", scanDeadlineMs });
      answered = true;
      out.delivered++;
    } catch (e) {
      if (e instanceof UploadHeld) {
        // This sender's budget is spent (their file waits for tomorrow), or the scanner failed on this file only (it's
        // tried again next run): the rest of the batch goes on.
        if (e.reason === "file") answered = true;
        if (e.reason === "budget" || e.reason === "file") {
          out.waiting++;
          continue;
        }
        // Still no scanner after waiting for it, or everyone's budget is spent: the rest stay held for the next run.
        out.waiting += due.length - i;
        break;
      }
      // The sender's own retry got there first: leave it to that request.
      if (e instanceof IntakeError && e.message === BEING_SAVED) continue;
      if (e instanceof IntakeError) {
        answered = true;
        // The completion has already discarded a flagged file; anything else it refused is discarded here.
        if (e.status !== 422) await drop(up, "held upload refused");
        if ("library" in d) await mailSender(receiver, d, `Your track wasn't added to Projects: ${d.label}`, e.status === 422 ? `"${d.label}": ${SCAN_REFUSED}` : `"${d.label}" wasn't added to Projects: ${e.message}`);
        else await mailSender(receiver, d, `Your ${d.kind} wasn't sent: ${d.label}`, e.status === 422 ? `"${d.label}" for ${receiver.name}: ${SCAN_REFUSED}` : `"${d.label}" for ${receiver.name} wasn't sent: ${e.message}`);
        out.refused++;
        continue;
      }
      // A failure after the track was saved (its upload row is gone with it) still delivered the track.
      if ("library" in d ? await libraryForUpload(receiver.id, up.id) : await trackForUpload(receiver.id, up.id)) {
        console.error("[held-uploads] after-save step failed", e);
        out.delivered++;
        continue;
      }
      // No track and no upload left: the file is lost. Never counted as delivered; the sender is told to send again.
      if (!(await q.get("SELECT 1 FROM uploads WHERE id = ?", up.id))) {
        if ("library" in d) await mailSender(receiver, d, `Your track wasn't added to Projects: ${d.label}`, `"${d.label}" wasn't added to Projects. Please upload it again: ${d.resend}`);
        else await mailSender(receiver, d, `Your ${d.kind} wasn't sent: ${d.label}`, `"${d.label}" for ${receiver.name} wasn't sent. Please send it again: ${d.resend}`);
        await recordIncident("upload_failed", "A held upload was lost before its track was made; its sender was told to send again", e instanceof Error ? `${e.message}\n${e.stack ?? ""}` : String(e), "held uploads");
        out.refused++;
        continue;
      }
      // Anything unexpected: logged, and the upload stays held (its claim runs out and the next run tries again).
      await recordIncident("upload_failed", "A held upload couldn't be finished", e instanceof Error ? `${e.message}\n${e.stack ?? ""}` : String(e), "held uploads");
    }
  }
  if (woken && !answered) await refundScanner(wakeCharge);
  return out;
}

/** How many uploads are waiting for their virus check, and since when: for ops and the health report. */
export async function heldUploads() {
  const row = await q.get<{ n: number; oldest: number | null }>("SELECT COUNT(*)::int AS n, MIN(held_at) AS oldest FROM uploads WHERE held_at IS NOT NULL");
  return { count: Number(row?.n ?? 0), oldest: row?.oldest == null ? null : Number(row.oldest) };
}
