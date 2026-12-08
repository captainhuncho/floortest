import "server-only";
import { recordIncidentOnce } from "./incidents";

/**
 * Virus check of an upload, on our own scanner (ClamAV in a small container we run: `scanner/`). The scanner reads the
 * file from R2 with its own read-only key, so the file never goes to a third-party service.
 *
 * On the live site (VERCEL_ENV=production) the check is required: if SCAN_URL or SCAN_SECRET is missing there, every
 * upload is refused as "unavailable" rather than accepted unscanned, and /api/health's detailed report says so
 * (Codex review, 19 Oct). Previews and local copies run without a scanner ("off"): the preview bucket isn't one the
 * scanner's key can read.
 *
 * The scanner sleeps after 10 idle minutes (owner, 26 Oct: it cost about $6.50 a month running all the time). Waking it
 * takes about 15–30 seconds (container start plus ClamAV loading its signatures). Starting an upload doesn't wake it: an
 * upload finished while it sleeps is held, and the held-uploads job (src/lib/held-uploads.ts) wakes it once per batch,
 * within the day's budget (src/lib/scan-budget.ts). The check waits through a wake-up: a "starting" answer or a refused
 * connection is asked again with growing pauses until the deadline. A scan that is running but slow is never cut short.
 *
 *   clean      → the upload carries on
 *   infected   → the upload is refused and discarded; the sender is told it couldn't be accepted
 *   unavailable → the upload is refused for now (fail closed): nothing unscanned reaches a desk while the scanner is on
 */
export type ScanResult =
  | { verdict: "clean" | "off" }
  | { verdict: "infected"; signature: string }
  // `file`: the scanner works but this file can't be checked (missing from storage, or a key it refuses).
  // `answered`: the scanner answered for this file but gave no verdict (a 5xx, a 400, a body without one): a held upload
  // is backed off (uploads.held_misses), never counted against.
  // `stop`: with `answered`, the scanner itself is failing (a 502 "Scan failed" that isn't a missing file: its bucket
  // keys, clamd): the held-uploads batch stops for this run rather than asking about every file.
  // None is set when it never answered at all (asleep, unreachable, timed out, still waking at the deadline).
  | { verdict: "unavailable"; error: string; file?: true; answered?: true; stop?: true };

/** The "Scan failed" reasons that mean the file itself is missing from storage (the scanner works; this file can't be read). */
const FILE_MISSING = new Set(["NoSuchKey", "NotFound"]);

/** Longest one check may take in all, wake-up included. The upload routes allow 180 s (`maxDuration`). */
const SCAN_DEADLINE_MS = 150_000;
/** Pauses between asks while the scanner wakes: 2 s, 4 s, then every 8 s. */
const WAKE_BACKOFF_MS = [2_000, 4_000, 8_000];
const HEALTH_TIMEOUT_MS = 5_000;
const WAKE_TIMEOUT_MS = 5_000;

/** True on the live site, where nothing may be accepted unscanned. */
export const scanRequired = () => process.env.VERCEL_ENV === "production";

/** Why scanning can't run with this configuration, or null when it's set up (or legitimately off on a preview). */
export function scanConfigProblem(): string | null {
  const url = process.env.SCAN_URL?.trim();
  const secret = process.env.SCAN_SECRET?.trim();
  if (url && !secret) return "SCAN_SECRET is not set: the scanner will refuse every check, so every upload is refused.";
  if (!url && scanRequired()) return "SCAN_URL is not set on the live site: uploads are refused until the virus scanner is configured.";
  return null;
}

const scanBase = () => process.env.SCAN_URL?.trim().replace(/\/$/, "");

/** Timings, overridable by tests; the local end-to-end copy shortens the deadline with SCAN_DEADLINE_MS. */
export type ScanTiming = { deadlineMs?: number; backoffMs?: number[] };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function scanStored(key: string, timing: ScanTiming = {}): Promise<ScanResult> {
  const url = scanBase();
  if (scanConfigProblem()) return { verdict: "unavailable", error: "scanner not configured" };
  if (!url) return { verdict: "off" };
  // SCAN_DEADLINE_MS (the local end-to-end copy) is a ceiling for every caller, the upload request's shorter wait included.
  const ceiling = Number(process.env.SCAN_DEADLINE_MS) || SCAN_DEADLINE_MS;
  const deadline = Date.now() + Math.min(timing.deadlineMs ?? ceiling, ceiling);
  const backoff = timing.backoffMs ?? WAKE_BACKOFF_MS;
  const pause = (attempt: number) => sleep(Math.min(backoff[Math.min(attempt, backoff.length - 1)], Math.max(0, deadline - Date.now())));
  let last = "scanner unreachable";
  for (let attempt = 0; ; attempt++) {
    const left = deadline - Date.now();
    if (left <= 0) return { verdict: "unavailable", error: `${last}; gave up waiting for the scanner to wake` };
    let r: Response;
    try {
      r = await fetch(`${url}/scan`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${process.env.SCAN_SECRET ?? ""}` },
        body: JSON.stringify({ key }),
        signal: AbortSignal.timeout(left),
      });
    } catch (e) {
      const name = e instanceof Error ? e.name : String(e);
      // Out of time (the scan itself or the wait for it): never "clean", and never retried past the deadline.
      if (name === "TimeoutError" || name === "AbortError") return { verdict: "unavailable", error: name };
      // Refused or dropped connection: the scanner is starting or restarting. Wait and ask again.
      last = name;
      await pause(attempt);
      continue;
    }
    // The container answered that the scan failed: asking again won't change that, so it's answered at once rather than
    // waited on like a wake-up. Only a missing file (NoSuchKey, NotFound) is this file's fault and counts a try. Every
    // other reason (AccessDenied from bad or rotated bucket keys, clamd down, a socket error, none given) is the scanner
    // failing: a scanner hold, refunded, no try counted, so a scanner-side outage never refuses a good upload. It backs
    // that upload off and stops the batch's run, so a fault with one odd file can't stop every run.
    if (r.status === 502 && r.headers.get("content-type")?.includes("application/json")) {
      const body = (await r.json().catch(() => ({}))) as { error?: string; reason?: string };
      if (body.error === "Scan failed") {
        const reason = String(body.reason ?? "unknown").slice(0, 60);
        return FILE_MISSING.has(reason) ? { verdict: "unavailable", error: `scan failed: ${reason}`, file: true } : { verdict: "unavailable", error: `scan failed: ${reason}`, answered: true, stop: true };
      }
      last = "scanner answered 502";
      await pause(attempt);
      continue;
    }
    // 502/503/504: the Worker is up but the container is still waking. Wait and ask again.
    if (r.status === 502 || r.status === 503 || r.status === 504) {
      last = `scanner answered ${r.status}`;
      await r.body?.cancel().catch(() => {});
      await pause(attempt);
      continue;
    }
    // 400 "Bad key": the scanner won't read this key. Both scanners list the folders they read, so this is the scanner's
    // list being behind the app (a new folder shipped before a scanner redeploy, or a scanner rollback), not a bad file:
    // never counted against the upload. Like any answer without a verdict it's held, refunded and backed off
    // (held_misses), so it doesn't wake the scanner every batch; the 30-day limit bounds the wait. The admins are told.
    if (r.status === 400) {
      const body = (await r.json().catch(() => ({}))) as { error?: string };
      if (body.error === "Bad key") {
        // Should never happen: the app stored a file in a folder the scanner won't read, so every upload there is stuck.
        const folder = `${key.split("/")[0].slice(0, 40)}/`;
        await recordIncidentOnce("scanner_bad_key", 6 * 60 * 60_000, "upload_failed", "The virus scanner refuses a storage folder: uploads stored there can't be checked", `folder ${folder}`, "virus check", { folder });
        return { verdict: "unavailable", error: "scanner answered 400 Bad key", answered: true };
      }
      return { verdict: "unavailable", error: "scanner answered 400", answered: true };
    }
    // The scanner answered for this file but gave no verdict: still "unavailable" (never counted against the file), but a
    // held upload is backed off and the batch goes on to the next file instead of stopping (src/lib/held-uploads.ts).
    if (!r.ok) return { verdict: "unavailable", error: `scanner answered ${r.status}`, answered: true };
    const body = (await r.json().catch(() => ({}))) as { clean?: boolean; signature?: string };
    if (body.clean === true) return { verdict: "clean" };
    if (body.clean === false) return { verdict: "infected", signature: String(body.signature ?? "unknown").slice(0, 120) };
    return { verdict: "unavailable", error: "scanner gave no verdict", answered: true };
  }
}

/**
 * Asks a sleeping scanner to start, without waiting for it. Called by the held-uploads job before its first check, after
 * charging the wake-up to the budget. Needs the secret, so nobody else can keep it running. Never throws.
 */
export async function wakeScanner(): Promise<void> {
  const url = scanBase();
  if (!url || scanConfigProblem()) return;
  try {
    const r = await fetch(`${url}/wake`, {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.SCAN_SECRET ?? ""}` },
      signal: AbortSignal.timeout(WAKE_TIMEOUT_MS),
    });
    await r.body?.cancel().catch(() => {});
  } catch {
    // Waking is only a head start: the check itself still waits for the scanner.
  }
}

/**
 * Whether the scanner is running right now, asked without waking it (`/status`): true, false (asleep or stopping), or
 * null when it can't tell (no scanner, an older scanner without /status, or no answer). An upload finished while it's
 * asleep is held for the next batch instead of waking it (src/lib/held-uploads.ts).
 */
export async function scannerAwake(): Promise<boolean | null> {
  const url = scanBase();
  if (!url) return null;
  try {
    const r = await fetch(`${url}/status`, { signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS) });
    const status = r.ok ? ((await r.json().catch(() => ({}))) as { container?: string }).container : undefined;
    if (!r.ok) await r.body?.cancel().catch(() => {});
    if (status === "running" || status === "healthy") return true;
    if (status === "stopped" || status === "stopped_with_code" || status === "stopping") return false;
    return null;
  } catch {
    return null;
  }
}

/**
 * The scanner's own health check, for /api/health's detailed report: "ok", "asleep" (the Worker answers and the
 * container is stopped until the next upload wakes it: not a fault), "down", or "off" when there is none. Asking
 * `/status` first means a health check never wakes a sleeping scanner.
 */
export async function scannerHealth(): Promise<"ok" | "asleep" | "down" | "off"> {
  const url = scanBase();
  if (!url) return "off";
  try {
    const s = await fetch(`${url}/status`, { signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS) });
    const status = s.ok ? ((await s.json().catch(() => ({}))) as { container?: string }).container : undefined;
    // Stopping is going to sleep, not a fault (Safety, 17 Nov). /health starts a container that isn't running, so it is
    // asked only of one that is already up; any other answer (unknown, none, an error) reads as down without waking it.
    if (status === "stopped" || status === "stopped_with_code" || status === "stopping") return "asleep";
    if (!s.ok) await s.body?.cancel().catch(() => {});
    if (status !== "running" && status !== "healthy") return "down";
    // /health needs the secret since 28 Oct (scanner/cloudflare/routes.js), like /wake and /scan.
    const r = await fetch(`${url}/health`, {
      headers: { Authorization: `Bearer ${process.env.SCAN_SECRET ?? ""}` },
      signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS),
    });
    const body = r.ok ? ((await r.json()) as { clamd?: boolean }) : null;
    return body?.clamd === true ? "ok" : "down";
  } catch {
    return "down";
  }
}

/** What senders are told (never the signature: that's for ops). */
export const SCAN_REFUSED = "This file couldn't be accepted: our virus check flagged it. Export the track again and send the new file.";
/** A file the scanner kept failing to check (src/lib/intake.ts HELD_MAX_TRIES): refused rather than held for a day. */
export const SCAN_FAILED = "We couldn't run the virus check on this file, so it wasn't sent. Export the track again and send the new file.";
