import { execFile } from "node:child_process";

/**
 * The optional second check after ClamAV: YARA-X's command-line tool (`yr scan <rules> <file>`) on the original uploaded
 * bytes, copied unchanged to a private temporary file. It prints one line per matching rule ("<rule> <file>") and nothing
 * for a clean file. An error or a timeout throws, and the service answers 502 "Scan failed", exactly as for a ClamAV
 * failure: the app holds the upload sealed and rescans it later (hold and rescan, never clean).
 */
export function runYara(file, { bin = "yr", rules, timeoutMs = 60_000 }) {
  return new Promise((resolve, reject) => {
    execFile(bin, ["scan", rules, file], { timeout: timeoutMs, killSignal: "SIGKILL", maxBuffer: 1 << 20 }, (err, stdout) => {
      if (err) {
        const e = new Error(err.killed ? "yara timed out" : "yara failed");
        e.name = err.killed ? "YaraTimeout" : "YaraError";
        return reject(e);
      }
      const matched = String(stdout)
        .split("\n")
        .map((line) => line.trim().split(/\s+/)[0])
        .filter(Boolean);
      resolve(matched.length ? { clean: false, signature: `YARA.${matched[0]}` } : { clean: true });
    });
  });
}
