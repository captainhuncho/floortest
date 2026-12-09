import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scanStream } from "./clamd.mjs";
import { EICAR } from "./eicar.mjs";
import { runYara } from "./yara.mjs";

/**
 * Self-checks run by systemd timers (systemd/floortest-scanner-check@.service):
 *   node check.mjs health  the running service's GET /health with the secret answers 200 { clamd: true }
 *   node check.mjs eicar   clamd flags EICAR and passes clean bytes; with YARA_ENABLED=1, YARA-X flags a harmless
 *                          Windows-program header and passes a clean file
 * Exit 0 when it passes, 1 when it fails (systemd shows the unit as failed). If HEALTH_PING_URL / EICAR_PING_URL is set
 * (an https heartbeat monitor), it is called on success and "<url>/fail" on failure, so a missed or failed run alerts.
 * Nothing about uploads is sent: only the ping itself.
 */
const env = process.env;
const mode = process.argv[2];
const clamd = { socketPath: env.CLAMD_SOCKET || "/run/clamav/clamd.ctl" };

async function health() {
  const r = await fetch(`http://127.0.0.1:${env.PORT || 8080}/health`, {
    headers: { Authorization: `Bearer ${env.SCAN_SECRET ?? ""}` },
    signal: AbortSignal.timeout(10_000),
  });
  const body = await r.json().catch(() => ({}));
  if (r.status !== 200 || body.clamd !== true) throw new Error(`health answered ${r.status}`);
}

async function eicar() {
  const bad = await scanStream([Buffer.from(EICAR)], clamd);
  if (bad.clean || !/eicar/i.test(bad.signature ?? "")) throw new Error("clamd did not flag EICAR");
  const good = await scanStream([Buffer.alloc(1 << 20, 7)], clamd);
  if (!good.clean) throw new Error(`clamd flagged clean bytes: ${good.signature}`);
  if (env.YARA_ENABLED !== "1") return;
  const dir = await mkdtemp(join(tmpdir(), "check-"));
  try {
    const yara = { bin: env.YARA_BIN || "/usr/local/bin/yr", rules: env.YARA_RULES, timeoutMs: Number(env.YARA_TIMEOUT_MS) || 60_000 };
    // A minimal Windows-program header (no code at all): the executable_upload_windows rule must flag it.
    const pe = Buffer.alloc(512);
    pe.write("MZ", 0, "latin1");
    pe.writeUInt32LE(0x80, 0x3c);
    pe.write("PE\0\0", 0x80, "latin1");
    await writeFile(join(dir, "pe"), pe);
    await writeFile(join(dir, "clean"), Buffer.alloc(1 << 20, 7));
    const flagged = await runYara(join(dir, "pe"), yara);
    if (flagged.clean) throw new Error("yara did not flag the test header");
    const clean = await runYara(join(dir, "clean"), yara);
    if (!clean.clean) throw new Error(`yara flagged clean bytes: ${clean.signature}`);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function pingMonitor(url, ok) {
  if (!url || !url.startsWith("https://")) return;
  await fetch(ok ? url : `${url.replace(/\/$/, "")}/fail`, { method: "POST", signal: AbortSignal.timeout(10_000) }).catch(() => {});
}

const checks = { health: [health, env.HEALTH_PING_URL], eicar: [eicar, env.EICAR_PING_URL] };
if (!checks[mode]) {
  console.error("usage: node check.mjs health|eicar");
  process.exit(2);
}
const [run, pingUrl] = checks[mode];
try {
  await run();
  console.log(`${mode} check passed`);
  await pingMonitor(pingUrl, true);
} catch (e) {
  console.error(`${mode} check failed: ${e instanceof Error ? e.message : String(e)}`);
  await pingMonitor(pingUrl, false);
  process.exit(1);
}
