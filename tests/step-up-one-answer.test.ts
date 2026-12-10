import { test } from "node:test";
import assert from "node:assert/strict";
import { testDataDir } from "./test-db";
// Gives server code the server build of next/navigation, as Next's bundler does.
import { inRequest, type Jar } from "./request-scope";
import { agreeTerms } from "./agree-terms";

// The check before a sensitive change gives one answer for a wrong password or a wrong code when two-step is on.
process.env.DATA_DIR = testDataDir("ft-step-up-answer-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.RESEND_API_KEY;
delete process.env.VERCEL_ENV;

const PASSWORD = "plum-orbit-lantern-42";

let n = 0;
async function person(twoStep: string | null) {
  const { q, now } = await import("../src/lib/db");
  const { sealSecret } = await import("../src/lib/totp");
  const { hashPassword } = await import("../src/lib/password-hash");
  n++;
  return Number((await q.get<{ id: number }>(
    "INSERT INTO users (email, password_hash, name, handle, plan, kind, tz, created_at, email_verified_at, totp_secret, totp_enabled_at) VALUES (?, ?, ?, ?, 'free', 'dj', 'UTC', ?, ?, ?, ?) RETURNING id",
    `stepans${n}@example.test`, await hashPassword(PASSWORD), `Step ${n}`, `stepans${n}`, now(), now(),
    twoStep ? sealSecret(twoStep, process.env.APP_SECRET!) : null, twoStep ? now() : null,
  ))!.id);
}

test("two-step on: a wrong password and a wrong code get the same answer; the right pair passes", async () => {
  const { stepUp, PASSWORD_OR_CODE_WRONG } = await import("../src/lib/step-up");
  const { newTotpSecret, totpCode, currentStep } = await import("../src/lib/totp");
  const secret = newTotpSecret();
  const id = await person(secret);
  const wrongPassword = await stepUp(id, "not-the-password", totpCode(secret, currentStep()));
  const wrongCode = await stepUp(id, PASSWORD, "000000");
  const noCode = await stepUp(id, PASSWORD, "");
  assert.equal(wrongPassword, PASSWORD_OR_CODE_WRONG);
  assert.equal(wrongCode, wrongPassword);
  assert.equal(noCode, wrongPassword);
  assert.equal(await stepUp(id, PASSWORD, totpCode(secret, currentStep() + 1)), null);
});

test("two-step off: a wrong password still says the password isn't right", async () => {
  const { stepUp, PASSWORD_WRONG } = await import("../src/lib/step-up");
  const id = await person(null);
  assert.equal(await stepUp(id, "not-the-password", ""), PASSWORD_WRONG);
  assert.equal(await stepUp(id, PASSWORD, ""), null);
});

test("turning two-step off: a wrong password and a wrong code get the same answer, and two-step stays on", async () => {
  const { q } = await import("../src/lib/db");
  const { createSession } = await import("../src/lib/auth");
  const { PASSWORD_OR_CODE_WRONG } = await import("../src/lib/step-up");
  const { disableTwoFactor } = await import("../src/app/dashboard/actions/security");
  const { newTotpSecret, totpCode, currentStep } = await import("../src/lib/totp");
  const secret = newTotpSecret();
  const id = await person(secret);
  await agreeTerms(id);
  const jar: Jar = new Map();
  await inRequest(jar, "203.0.113.48", () => createSession(id));
  const turnOff = async (password: string, code: string) => {
    const form = new FormData();
    form.set("password", password);
    form.set("code", code);
    return (await inRequest(jar, "203.0.113.48", () => disableTwoFactor({}, form), { dropAfter: true })).answer;
  };
  const wrongPassword = await turnOff("not-the-password", totpCode(secret, currentStep()));
  const wrongCode = await turnOff(PASSWORD, "000000");
  assert.deepEqual(wrongPassword, { error: PASSWORD_OR_CODE_WRONG });
  assert.deepEqual(wrongCode, wrongPassword);
  const on = await q.get<{ t: number | null }>("SELECT totp_enabled_at AS t FROM users WHERE id = ?", id);
  assert.ok(on?.t, "two-step is still on");
});
