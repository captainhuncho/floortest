import http from "node:http";
import { GetObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { createHandler } from "./app.mjs";

/**
 * FloorTest's virus scanner on our own server (scanner-vps/RUNBOOK.md). Listens on 127.0.0.1 only; Caddy in front
 * terminates HTTPS. Reads the file from the audio bucket with its own read-only key and streams it through clamd on the
 * local socket; YARA-X runs after ClamAV only when YARA_ENABLED=1.
 *
 * Env (/etc/floortest-scanner/scanner.env, see .env.example): SCAN_SECRET, S3_ENDPOINT, S3_BUCKET, SCAN_ACCESS_KEY_ID,
 * SCAN_SECRET_ACCESS_KEY, PORT, CLAMD_SOCKET, SCAN_CONCURRENCY, YARA_ENABLED, YARA_BIN, YARA_RULES, YARA_TIMEOUT_MS.
 */
const env = process.env;
const { SCAN_SECRET = "", S3_ENDPOINT, S3_BUCKET, SCAN_ACCESS_KEY_ID, SCAN_SECRET_ACCESS_KEY } = env;
if (SCAN_SECRET.length < 32 || !S3_ENDPOINT || !S3_BUCKET || !SCAN_ACCESS_KEY_ID || !SCAN_SECRET_ACCESS_KEY) {
  console.error("Missing settings: SCAN_SECRET (32+ characters), S3_ENDPOINT, S3_BUCKET, SCAN_ACCESS_KEY_ID, SCAN_SECRET_ACCESS_KEY");
  process.exit(1);
}
const yaraOn = env.YARA_ENABLED === "1";
if (yaraOn && !env.YARA_RULES) {
  console.error("YARA_ENABLED=1 needs YARA_RULES (the rules folder)");
  process.exit(1);
}

const s3 = new S3Client({
  region: "auto",
  endpoint: S3_ENDPOINT,
  credentials: { accessKeyId: SCAN_ACCESS_KEY_ID, secretAccessKey: SCAN_SECRET_ACCESS_KEY },
  requestChecksumCalculation: "WHEN_REQUIRED",
  responseChecksumValidation: "WHEN_REQUIRED",
});

const handler = createHandler({
  secret: SCAN_SECRET,
  getObject: async (key) => (await s3.send(new GetObjectCommand({ Bucket: S3_BUCKET, Key: key }), { abortSignal: AbortSignal.timeout(120_000) })).Body,
  clamd: { socketPath: env.CLAMD_SOCKET || "/run/clamav/clamd.ctl" },
  maxScans: Number(env.SCAN_CONCURRENCY) > 0 ? Number(env.SCAN_CONCURRENCY) : 3,
  yara: yaraOn ? { bin: env.YARA_BIN || "/usr/local/bin/yr", rules: env.YARA_RULES, timeoutMs: Number(env.YARA_TIMEOUT_MS) || 60_000 } : null,
});

const PORT = Number(env.PORT || 8080);
const server = http.createServer(handler).listen(PORT, "127.0.0.1", () => console.log(`scanner listening on 127.0.0.1:${PORT}, yara ${yaraOn ? "on" : "off"}`));

// systemd stops the service with SIGTERM: stop taking requests, let a running scan finish, then exit.
const stopNow = (signal) => {
  console.log(`scanner stopping (${signal})`);
  server.close(() => process.exit(0));
  server.closeIdleConnections();
  setTimeout(() => process.exit(0), 20_000).unref();
};
process.on("SIGTERM", () => stopNow("SIGTERM"));
process.on("SIGINT", () => stopNow("SIGINT"));
