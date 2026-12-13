import crypto from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { ping, scanStream } from "./clamd.mjs";
import { runYara } from "./yara.mjs";

/**
 * The scan service's routes, the same contract as the Cloudflare scanner (scanner/server.mjs + scanner/cloudflare), so
 * src/lib/scan.ts doesn't change:
 *   GET  /status  open; { container: "running", clamd: "ready" } when clamd answers PING, else { container: "starting",
 *                 clamd: "not ready" } (both 200). Readiness only: no version, signature date or stack detail. The PING is
 *                 cached for STATUS_CACHE_MS so this open route can't be used to hammer clamd. The app reads "running" as
 *                 awake and anything else as "can't tell" (src/lib/scan.ts scannerAwake); its health check reads "down".
 *   GET  /health  secret; 200 { clamd: true } or 503 { clamd: false }
 *   POST /wake    secret; 202 { waking: true }. Nothing to wake on this server; kept so the held-uploads job works as is.
 *   POST /scan    secret; { key } -> 200 { clean: true } or { clean: false, signature }, 400 Bad key, 413 Too large,
 *                 503 { error: "Scanner unavailable", reason } when clamd or YARA-X is unreachable, down, times out or
 *                 fails to run: the app waits, asks again, then holds the upload sealed without using up its tries.
 *                 502 { error: "Scan failed", reason } when this file can't be checked (unreadable in the bucket, or
 *                 clamd answers an error for it): the app holds it and counts a try, as with the Cloudflare scanner.
 *                 A failure is never answered "clean"; only a real detection is { clean: false }.
 *                 503 { error: "Busy" } when maxScans are already running: the app waits, asks again, then holds.
 * Anything else is 404; a missing or wrong secret is 401.
 *
 * deps: secret, getObject(key) -> async iterable of bytes, clamd ({ socketPath } or { host, port }), yara (null when off,
 * else { bin, rules, timeoutMs }), maxScans (scans at once, default 3), log.
 */
export const STATUS_CACHE_MS = 5_000;

export function createHandler({ secret, getObject, clamd, yara = null, maxScans = 3, log = console, now = Date.now }) {
  let running = 0;
  // One PING at a time, reused for STATUS_CACHE_MS.
  let ready = { at: -Infinity, up: Promise.resolve(false) };
  const clamdReady = () => {
    if (now() - ready.at >= STATUS_CACHE_MS) ready = { at: now(), up: ping(clamd).catch(() => false) };
    return ready.up;
  };
  const wanted = Buffer.from(`Bearer ${secret}`);
  const authorised = (h = "") => {
    const given = Buffer.from(h);
    return given.length === wanted.length && crypto.timingSafeEqual(given, wanted);
  };

  const scanKey = async (key) => {
    const body = await getObject(key);
    if (!yara) return scanStream(body, clamd);
    // YARA-X needs a file: an unchanged copy of the original bytes in this service's private /tmp, removed right after.
    const dir = await mkdtemp(join(tmpdir(), "scan-"));
    const file = join(dir, "upload");
    try {
      await pipeline(body, createWriteStream(file, { mode: 0o600 }));
      const clam = await scanStream(createReadStream(file), clamd);
      if (!clam.clean) return clam;
      return await runYara(file, yara);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  };

  return async (req, res) => {
    try {
      const route = `${req.method} ${req.url}`;
      if (route === "GET /status") {
        const up = await clamdReady();
        return send(res, 200, up ? { container: "running", clamd: "ready" } : { container: "starting", clamd: "not ready" });
      }
      if (!["GET /health", "POST /wake", "POST /scan"].includes(route)) return send(res, 404, { error: "Not found" });
      if (!authorised(req.headers.authorization)) return send(res, 401, { error: "Unauthorized" });
      if (route === "POST /wake") return send(res, 202, { waking: true });
      if (route === "GET /health") {
        const up = await ping(clamd);
        return send(res, up ? 200 : 503, { clamd: up });
      }
      let raw = "";
      for await (const c of req) {
        raw += c;
        if (raw.length > 2000) return send(res, 413, { error: "Too large" });
      }
      let key;
      try {
        key = JSON.parse(raw || "{}")?.key;
      } catch {
        // Not JSON: the same answer as a missing or bad key (the app counts it as this file failing, not as a scanner fault).
      }
      if (!validKey(key)) return send(res, 400, { error: "Bad key" });
      if (running >= maxScans) return send(res, 503, { error: "Busy" });
      running++;
      let result;
      try {
        result = await scanKey(key);
      } finally {
        running--;
      }
      // Logged without the file name beyond its folder: enough to trace, nothing about the music.
      log.log(JSON.stringify({ at: new Date().toISOString(), folder: key.split("/").slice(0, 2).join("/"), clean: result.clean, signature: result.signature }));
      return send(res, 200, result);
    } catch (e) {
      log.error(JSON.stringify({ at: new Date().toISOString(), error: e instanceof Error ? e.message : String(e) }));
      // The error's type only (e.g. AccessDenied, NoSuchKey, YaraTimeout; a socket error reads "Error", as on the Cloudflare scanner): enough to fix a setting, nothing secret.
      const reason = (e && (e.Code || e.name || e.code)) || "Error";
      if (e && e.engine) return send(res, 503, { error: "Scanner unavailable", reason: String(reason).slice(0, 60) });
      return send(res, 502, { error: "Scan failed", reason: String(reason).slice(0, 60) });
    }
  };
}

// Only the folders the app stores uploads in (audio, stems, artwork, Projects), no "..", no leading slash: the read-only
// key can reach nothing else through this service.
export const validKey = (k) => typeof k === "string" && k.length < 300 && /^(audio|stems|track-art|library)\/[A-Za-z0-9/_.-]+$/.test(k) && !k.includes("..");

function send(res, status, body) {
  if (res.headersSent) return res.end();
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(JSON.stringify(body));
}
