// End-to-end check of the public sending flow against any deployment, following today's sending rules: a sender
// without an account confirms their email with a 6-digit code (after the bot check), ticks the Terms when asked,
// picks a mix status, release status and AI use, and gives an Instagram or streaming profile.
//
// Usage: npm run smoke -- <base-url> <receiver-handle>
//   e.g. npm run smoke -- http://localhost:3000 maxwell
//
// Where the code comes from (the full send needs one; without it the send checks are skipped, never faked):
//   SMOKE_MAIL_URL   a stand-in inbox like e2e/fake-mail.mjs (local runs: start the app with MAIL_SINK_URL pointing at it)
//   a terminal       otherwise, if this runs in a terminal, it asks you to type the code from the email
// Other settings, all optional:
//   SMOKE_EMAIL      the sender address (default smoke+<time>@example.com; use an inbox you can read when typing the code)
//   SMOKE_TURNSTILE  a bot-check token, only where the deployment uses Cloudflare's published test keys
//   VERCEL_AUTOMATION_BYPASS_SECRET  for a protected Vercel preview; sent only to <base-url>, never printed
//
// The default handle is the owner's: a run with a code against the live site puts a real track in their inbox, so name
// a test receiver there, and run the live site only with the owner's yes.
// A full run creates one real track and one Terms acceptance for the smoke address on that deployment. Delete the
// track from the receiver's dashboard afterwards. Exit codes: 0 all passed, 1 a check failed, 2 send checks skipped.

import readline from "node:readline/promises";

const [base = "http://localhost:3000", handle = "maxwell"] = process.argv.slice(2);
const origin = new URL(base).origin;
const email = (process.env.SMOKE_EMAIL || `smoke+${Date.now()}@example.com`).toLowerCase();
const bypass = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;
const jar = new Map<string, string>();

/** fetch with the bypass header and this run's cookies, both only for the deployment under test. */
async function http(path: string, init: RequestInit = {}) {
  const url = new URL(path, base);
  if (url.origin !== origin) return fetch(url, { ...init, signal: AbortSignal.timeout(30_000) });
  const headers = new Headers(init.headers);
  if (bypass) headers.set("x-vercel-protection-bypass", bypass);
  if (jar.size) headers.set("cookie", [...jar].map(([k, v]) => `${k}=${v}`).join("; "));
  const res = await fetch(url, { ...init, headers, redirect: "manual", signal: AbortSignal.timeout(30_000) });
  for (const c of res.headers.getSetCookie()) {
    const [pair] = c.split(";");
    const at = pair.indexOf("=");
    if (at > 0) jar.set(pair.slice(0, at).trim(), pair.slice(at + 1).trim());
  }
  return res;
}

const post = (path: string, body: unknown) =>
  http(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

async function json(res: Response): Promise<Record<string, unknown>> {
  try {
    return (await res.json()) as Record<string, unknown>;
  } catch {
    return { error: `HTTP ${res.status}, not JSON` };
  }
}

function wav(seconds = 6, bpm = 124) {
  const rate = 22050;
  const n = rate * seconds;
  const beat = (60 / bpm) * rate;
  const buf = Buffer.alloc(44 + n * 2);
  buf.write("RIFF", 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write("WAVE", 8); buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22); buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write("data", 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) {
    const t = (i % beat) / rate;
    buf.writeInt16LE(Math.round(Math.sin(2 * Math.PI * (50 + 120 * Math.exp(-t * 30)) * t) * Math.exp(-t * 9) * 29000), 44 + i * 2);
  }
  return buf;
}

/** The sender details today's form asks for. */
const details = (fileName: string, size: number) => ({
  name: "Smoke Test",
  email,
  title: `Smoke ${new Date().toISOString()}`,
  artist: "Smoke Test",
  genre: "Other",
  mix_status: "mastered",
  release_status: "unsigned",
  ai_use: "none",
  sender_instagram: "@floortest.smoke",
  fileName,
  size,
});

/** The newest 6-digit code sent to the smoke address, from the stand-in inbox or typed by a person. */
async function readCode(since: number): Promise<string | null> {
  const inbox = process.env.SMOKE_MAIL_URL;
  if (inbox) {
    for (let i = 0; i < 20; i++) {
      const box = (await (await fetch(`${inbox}?to=${encodeURIComponent(email)}`, { signal: AbortSignal.timeout(10_000) })).json()) as { body: string; at: number }[];
      const code = box.filter((m) => m.at >= since).at(-1)?.body.match(/\b(\d{6})\b/)?.[1];
      if (code) return code;
      await new Promise((r) => setTimeout(r, 500));
    }
    return null;
  }
  if (!process.stdin.isTTY) return null;
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const typed = (await rl.question(`6-digit code emailed to ${email} (Enter to skip): `)).replace(/\D/g, "");
  rl.close();
  return typed.length === 6 ? typed : null;
}

/** Start, upload and complete one file, ticking the Terms if the deployment asks. */
async function send(file: Buffer, fileName: string) {
  let start = await post(`/api/submit/${handle}`, details(fileName, file.length));
  let s = await json(start);
  if (start.status === 409 && s.termsNeeded) {
    start = await post(`/api/submit/${handle}`, { ...details(fileName, file.length), terms_tick: true, terms_hash: s.termsHash });
    s = await json(start);
  }
  if (!start.ok) return { step: "start", status: start.status, error: s.error };
  const target = s.target as { url: string; headers: Record<string, string> };
  const put = await http(target.url, { method: "PUT", headers: target.headers, body: new Uint8Array(file) });
  if (!put.ok) return { step: "upload", status: put.status, error: (await put.text()).slice(0, 200) };
  const done = await post(`/api/submit/${handle}/complete`, { uploadId: s.uploadId, duration: 6 });
  const d = await json(done);
  if (done.status === 202) return { step: "held", status: 202, error: d.message };
  return done.ok ? { step: "done", status: done.status, token: d.token as string } : { step: "complete", status: done.status, error: d.error };
}

(async () => {
  let failed = 0;
  let skipped = 0;
  const check = (name: string, ok: boolean, detail: unknown) => {
    console.log(`${ok ? "PASS" : "FAIL"}  ${name}`, ok ? "" : JSON.stringify(detail));
    if (!ok) failed++;
  };
  const skip = (name: string, why: string) => {
    console.log(`SKIP  ${name} (${why})`);
    skipped++;
  };

  const health = await http("/api/health");
  check("health endpoint answers", health.ok, { status: health.status });
  const page = await http(`/${handle}`);
  check(`receiver page /${handle} loads`, page.ok, { status: page.status });

  // Nothing starts before the email is confirmed.
  const early = await post(`/api/submit/${handle}`, details("early.wav", 1000));
  const e = await json(early);
  check("unconfirmed sender is asked for a code", early.status === 401 && e.needsCode === true, { status: early.status, error: e.error });

  const since = Date.now() - 1000;
  const ask = await post("/api/sender-code", { action: "send", email, turnstile: process.env.SMOKE_TURNSTILE ?? "" });
  const a = await json(ask);
  let code: string | null = null;
  if (ask.status === 403) skip("email code", `bot check is on here: ${a.error}`);
  else if (!ask.ok) check("email code is sent", false, { status: ask.status, error: a.error });
  else if (!(code = await readCode(since))) skip("email code", "no SMOKE_MAIL_URL and no code typed");

  if (code) {
    const confirm = await post("/api/sender-code", { action: "check", email, code });
    const c = await json(confirm);
    check("email code confirms the sender", confirm.ok && c.ok === true, { status: confirm.status, error: c.error });
    if (confirm.ok) {
      const good = await send(wav(), "Smoke Test - Kick Loop.wav");
      check("real WAV is delivered", good.step === "done" && !!good.token, good);
      if (good.token) {
        const receipt = await http(`/receipt/${good.token}`);
        check("sender receipt page loads", receipt.ok, { status: receipt.status });
      }
      const fake = await send(Buffer.from("MZ this is not audio at all, just a disguised file"), "not-audio.wav");
      // Never print a receipt token: it is a private link.
      check("disguised file is refused", fake.step === "complete" && fake.status === 415, { step: fake.step, status: fake.status, error: fake.error });
    }
  }
  if (!code) skip("real WAV, receipt and disguised file", "they need a confirmed email");

  console.log(failed ? `\n${failed} check(s) failed` : skipped ? `\nNo failures; ${skipped} skipped, so the send itself wasn't checked` : "\nAll checks passed");
  process.exit(failed ? 1 : skipped ? 2 : 0);
})();

export {};
