import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { testDataDir } from "./test-db";

// Board #212 (Safety, 29 Nov): the app can read stored receiver emails (GET /api/v1/settings/emails/:id), so every
// receiver-audience email that carries a sign-in code, token or private link must pass it in `secrets`, which stores it
// as HIDDEN (src/lib/mail.ts). If one doesn't, this fails and the emails route waits.
process.env.DATA_DIR = testDataDir("ft-receiver-mail-hidden-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.RESEND_API_KEY;
delete process.env.VERCEL_ENV;

/** Every sendMail({...}) / queueMail({...}) call in src whose options say audience "receiver", as source text. */
function receiverCalls() {
  const files: string[] = [];
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.tsx?$/.test(e.name)) files.push(p);
    }
  };
  walk("src");
  const calls: { file: string; text: string }[] = [];
  for (const file of files) {
    const src = fs.readFileSync(file, "utf8");
    for (const m of src.matchAll(/(?:sendMail|queueMail)\(\s*\{/g)) {
      let depth = 0;
      let i = m.index! + m[0].length - 1;
      for (; i < src.length; i++) {
        if (src[i] === "{") depth++;
        else if (src[i] === "}" && --depth === 0) break;
      }
      const text = src.slice(m.index!, i + 1);
      if (/audience:\s*"receiver"/.test(text)) calls.push({ file, text });
    }
  }
  return calls;
}

/** Interpolated values that are codes, tokens or bearer-link secrets by name. */
const SECRET_LIKE = /\$\{\s*([A-Za-z_]*(?:token|Token|code|Code|secret|Secret|otp|magic)[A-Za-z_]*)\s*\}/g;

test("every receiver email that interpolates a code, token or secret passes it in `secrets`", () => {
  const calls = receiverCalls();
  assert.ok(calls.length >= 25, `found ${calls.length} receiver emails: the scan is still reading the source`);
  const carrying: string[] = [];
  for (const { file, text } of calls) {
    const used = new Set([...text.matchAll(SECRET_LIKE)].map((m) => m[1]));
    if (!used.size) continue;
    carrying.push(file);
    const secrets = /secrets:\s*\[([^\]]*)\]/.exec(text)?.[1] ?? "";
    for (const v of used) assert.ok(new RegExp(`\\b${v}\\b`).test(secrets), `${file}: \${${v}} is in the email but not in secrets`);
  }
  // Reset link, email confirmation link, team invite link, app confirmation code: the scan must keep seeing them.
  for (const f of ["src/lib/password-reset.ts", "src/lib/security.ts", "src/app/dashboard/actions/account-team.ts", "src/lib/app-email-code.ts"])
    assert.ok(carrying.includes(f), `${f} carries a secret and was checked`);
});

test("a receiver email's stored copy shows HIDDEN in place of the secret, subject included", async () => {
  const { q } = await import("../src/lib/db");
  const { queueMail, HIDDEN } = await import("../src/lib/mail");
  const code = "483920";
  const token = "tok_" + "z".repeat(30);
  const id = await queueMail({
    userId: null,
    audience: "receiver",
    to: "hidden@example.test",
    secrets: [code, token],
    subject: `${code} is your code`,
    body: `Code ${code}\nLink https://floortest.test/reset/${token}`,
  });
  const row = (await q.get<{ subject: string; body: string }>("SELECT subject, body FROM outbox WHERE id = ?", id))!;
  for (const s of [row.subject, row.body]) {
    assert.ok(!s.includes(code) && !s.includes(token), s);
    assert.ok(s.includes(HIDDEN));
  }
});
