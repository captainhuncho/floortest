import { test, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import net from "node:net";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { createHandler } from "../scanner-vps/app.mjs";
import { EICAR } from "../scanner-vps/eicar.mjs";

// The VPS scanner (scanner-vps/) must answer exactly like the Cloudflare one, so src/lib/scan.ts doesn't change. clamd is
// a fake on a local socket that speaks the real INSTREAM protocol; YARA-X is a fake `yr` script.
const dir = mkdtempSync(join(tmpdir(), "svps-"));
after(() => rmSync(dir, { recursive: true, force: true }));
const SECRET = "s".repeat(32);
const auth = { Authorization: `Bearer ${SECRET}` };

function fakeClamd(socketPath: string) {
  return net
    .createServer((sock) => {
      let buf = Buffer.alloc(0);
      sock.on("data", (d) => {
        buf = Buffer.concat([buf, Buffer.from(d)]);
        if (buf.toString("latin1").startsWith("zPING\0")) return void sock.end("PONG\0");
        if (!buf.toString("latin1").startsWith("zINSTREAM\0")) return;
        let at = 10;
        const body: Buffer[] = [];
        while (at + 4 <= buf.length) {
          const len = buf.readUInt32BE(at);
          if (len === 0) {
            const text = Buffer.concat(body).toString("latin1");
            if (text.includes("SIZELIMIT")) return void sock.end("INSTREAM size limit exceeded. ERROR\0");
            return void sock.end(text.includes(EICAR) ? "stream: Eicar-Test-Signature FOUND\0" : "stream: OK\0");
          }
          if (at + 4 + len > buf.length) return;
          body.push(buf.subarray(at + 4, at + 4 + len));
          at += 4 + len;
        }
      });
    })
    .listen(socketPath);
}

const clamdUp = join(dir, "clamd.sock");
const clamdServer = fakeClamd(clamdUp);
after(() => clamdServer.close());

// Fake `yr scan <rules> <file>`: "sleep" rules hang, "fail" rules exit 2, otherwise a file containing TRIGGER matches.
const yr = join(dir, "yr");
writeFileSync(
  yr,
  `#!/usr/bin/env node
const fs = require("node:fs");
const [, , , rules, file] = process.argv;
if (rules.endsWith("sleep")) setTimeout(() => {}, 30000);
else if (rules.endsWith("fail")) { console.error("rules failed to compile"); process.exit(2); }
else if (fs.readFileSync(file, "latin1").includes("TRIGGER")) console.log("audio_with_embedded_windows_program " + file);
`,
);
chmodSync(yr, 0o755);

const files: Record<string, Buffer> = {
  "audio/1/clean.wav": Buffer.alloc(3 << 20, 1),
  "audio/1/eicar.wav": Buffer.from(EICAR),
  "stems/1/trick.wav": Buffer.from("RIFF....TRIGGER"),
  "audio/1/odd.wav": Buffer.from("RIFF....SIZELIMIT"),
};
async function getObject(key: string) {
  if (!files[key]) throw Object.assign(new Error("The specified key does not exist."), { name: "NoSuchKey" });
  return (async function* () {
    yield files[key];
  })();
}
const quiet = { log: () => {}, error: () => {} };

async function start(opts: { clamd?: string; clamdTimeoutMs?: number; yara?: { rules: string; timeoutMs?: number } | null; now?: () => number } = {}) {
  const handler = createHandler({
    now: opts.now,
    secret: SECRET,
    getObject,
    clamd: { socketPath: opts.clamd ?? clamdUp, timeoutMs: opts.clamdTimeoutMs },
    yara: opts.yara ? { bin: yr, ...opts.yara } : null,
    log: quiet,
  });
  const server = http.createServer(handler).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  after(() => server.close());
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
const scan = (base: string, key: string) =>
  fetch(`${base}/scan`, { method: "POST", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify({ key }) });

test("/status with clamd down says not ready, with no version or stack detail; clamd is asked at most every 5 s", async () => {
  let t = 0;
  const later = join(dir, "later.sock");
  const base = await start({ clamd: later, now: () => t });
  const r = await fetch(`${base}/status`);
  assert.equal(r.status, 200);
  const body = await r.json();
  assert.deepEqual(body, { container: "starting", clamd: "not ready" });
  assert.doesNotMatch(JSON.stringify(body), /ClamAV|\d+\.\d+|Error|stack/i);

  // clamd comes up: the cached answer stands until STATUS_CACHE_MS has passed, then it reads ready.
  const up = fakeClamd(later);
  after(() => up.close());
  await new Promise((ok) => (up.listening ? ok(null) : up.once("listening", ok)));
  t = 1_000;
  assert.deepEqual(await (await fetch(`${base}/status`)).json(), { container: "starting", clamd: "not ready" });
  t = 6_000;
  assert.deepEqual(await (await fetch(`${base}/status`)).json(), { container: "running", clamd: "ready" });
});

test("/status is open and says running with clamd ready, so the app never holds uploads for a sleeping scanner", async () => {
  const base = await start();
  const r = await fetch(`${base}/status`);
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { container: "running", clamd: "ready" });
  assert.equal(r.headers.get("server"), null, "no Server header from the service");
  assert.equal(r.headers.get("x-powered-by"), null);
});

test("every other route needs the secret; unknown routes are not found", async () => {
  const base = await start();
  for (const [method, path] of [["GET", "/health"], ["POST", "/wake"], ["POST", "/scan"]]) {
    for (const a of [undefined, "Bearer wrong", `Bearer ${SECRET}x`]) {
      const r = await fetch(`${base}${path}`, { method, headers: a ? { Authorization: a } : {} });
      assert.equal(r.status, 401, `${method} ${path} with ${a ?? "no secret"}`);
      assert.deepEqual(await r.json(), { error: "Unauthorized" });
    }
  }
  assert.equal((await fetch(`${base}/admin`)).status, 404);
  assert.equal((await fetch(`${base}/health`, { method: "POST", headers: auth })).status, 404);
});

test("/wake answers 202 like the Cloudflare Worker; /health reports clamd", async () => {
  const base = await start();
  const w = await fetch(`${base}/wake`, { method: "POST", headers: auth });
  assert.equal(w.status, 202);
  assert.deepEqual(await w.json(), { waking: true });
  const h = await fetch(`${base}/health`, { headers: auth });
  assert.equal(h.status, 200);
  assert.deepEqual(await h.json(), { clamd: true });
  const down = await start({ clamd: join(dir, "nothing.sock") });
  const d = await fetch(`${down}/health`, { headers: auth });
  assert.equal(d.status, 503);
  assert.deepEqual(await d.json(), { clamd: false });
});

test("request checks: bad keys are 400, oversized bodies 413", async () => {
  const base = await start();
  for (const key of ["../etc/passwd", "audio/../x", "/audio/1.wav", "private/1.wav", 42]) {
    const r = await scan(base, key as string);
    assert.equal(r.status, 400, String(key));
    assert.deepEqual(await r.json(), { error: "Bad key" });
  }
  const big = await fetch(`${base}/scan`, { method: "POST", headers: auth, body: JSON.stringify({ key: "audio/" + "a".repeat(2100) }) });
  assert.equal(big.status, 413);
});

for (const yaraOn of [false, true]) {
  const label = yaraOn ? "YARA-X on" : "YARA-X off";
  test(`${label}: a clean file is clean and EICAR is infected`, async () => {
    const base = await start({ yara: yaraOn ? { rules: join(dir, "rules") } : null });
    const c = await scan(base, "audio/1/clean.wav");
    assert.equal(c.status, 200);
    assert.deepEqual(await c.json(), { clean: true });
    const e = await scan(base, "audio/1/eicar.wav");
    assert.equal(e.status, 200);
    assert.deepEqual(await e.json(), { clean: false, signature: "Eicar-Test-Signature" });
  });
}

test("YARA-X on: a rule match is infected with a YARA signature; off, the same file passes ClamAV", async () => {
  const on = await start({ yara: { rules: join(dir, "rules") } });
  assert.deepEqual(await (await scan(on, "stems/1/trick.wav")).json(), { clean: false, signature: "YARA.audio_with_embedded_windows_program" });
  const off = await start();
  assert.deepEqual(await (await scan(off, "stems/1/trick.wav")).json(), { clean: true });
});

// Hold and rescan, never clean (src/lib/scan.ts). Engine down (clamd or YARA-X unreachable, down, timing out, failing
// to run) is 503: the app waits, asks again, then holds the upload without using up its tries. A failure about this file
// (unreadable, or clamd answers an error for it) is 502 "Scan failed": held, one try counted, as on the Cloudflare scanner.
const expectFailure = async (r: Response, status: 502 | 503, reason: string) => {
  assert.equal(r.status, status);
  assert.equal(r.headers.get("content-type"), "application/json");
  const body = await r.json();
  assert.deepEqual(body, { error: status === 503 ? "Scanner unavailable" : "Scan failed", reason });
  assert.equal("clean" in body, false, "a failure is never clean or infected");
};

test("engine down = 503, no tries used: clamd unreachable", async () => {
  const base = await start({ clamd: join(dir, "nothing.sock") });
  await expectFailure(await scan(base, "audio/1/clean.wav"), 503, "Error");
});

test("engine down = 503, no tries used: clamd times out", async () => {
  const silent = join(dir, "silent.sock");
  const server = net.createServer(() => {}).listen(silent);
  after(() => server.close());
  const base = await start({ clamd: silent, clamdTimeoutMs: 200 });
  await expectFailure(await scan(base, "audio/1/clean.wav"), 503, "Error");
});

test("engine down = 503, no tries used: YARA-X times out or fails to run", async () => {
  const slow = await start({ yara: { rules: join(dir, "rules-sleep"), timeoutMs: 300 } });
  await expectFailure(await scan(slow, "audio/1/clean.wav"), 503, "YaraTimeout");
  const broken = await start({ yara: { rules: join(dir, "rules-fail") } });
  await expectFailure(await scan(broken, "audio/1/clean.wav"), 503, "YaraError");
});

test("a failure about this file stays 502 Scan failed: unreadable, or clamd answers an error for it", async () => {
  const base = await start();
  await expectFailure(await scan(base, "audio/1/missing.wav"), 502, "NoSuchKey");
  await expectFailure(await scan(base, "audio/1/odd.wav"), 502, "Error");
});

test("a body that isn't JSON is 400 Bad key, not a scanner failure", async () => {
  const base = await start();
  for (const body of ["{not json", "null", "[]", '"audio/1/clean.wav"']) {
    const r = await fetch(`${base}/scan`, { method: "POST", headers: auth, body });
    assert.equal(r.status, 400, body);
    assert.deepEqual(await r.json(), { error: "Bad key" });
  }
});

test("past the concurrency limit a scan is 503 Busy (the app holds and retries); a freed slot scans again", async () => {
  const gates: Array<() => void> = [];
  const slowGet = async (key: string) => {
    await new Promise<void>((r) => gates.push(r));
    return getObject(key);
  };
  for (const maxScans of [undefined, 2]) {
    const limit = maxScans ?? 3; // undefined checks the default
    const handler = createHandler({ secret: SECRET, getObject: slowGet, clamd: { socketPath: clamdUp }, maxScans, log: quiet });
    const server = http.createServer(handler).listen(0, "127.0.0.1");
    await new Promise((r) => server.once("listening", r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const running = Array.from({ length: limit }, () => scan(base, "audio/1/clean.wav"));
    while (gates.length < limit) await new Promise((r) => setTimeout(r, 5));
    const busy = await scan(base, "audio/1/clean.wav");
    assert.equal(busy.status, 503);
    assert.deepEqual(await busy.json(), { error: "Busy" });
    gates.splice(0).forEach((open) => open());
    for (const r of await Promise.all(running)) assert.deepEqual(await r.json(), { clean: true });
    const again = scan(base, "audio/1/clean.wav");
    while (gates.length < 1) await new Promise((r) => setTimeout(r, 5));
    gates.splice(0).forEach((open) => open());
    assert.deepEqual(await (await again).json(), { clean: true });
    server.close();
  }
});
