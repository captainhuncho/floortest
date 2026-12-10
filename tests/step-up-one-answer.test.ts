import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { testDataDir } from "./test-db";
// Gives server code the server build of next/navigation, as Next's bundler does.
import "./request-scope";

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

test("turning two-step off gives the same one answer for a wrong password or a wrong code", () => {
  const src = fs.readFileSync(new URL("../src/app/dashboard/actions/security.ts", import.meta.url), "utf8");
  const body = src.slice(src.indexOf("export async function disableTwoFactor"), src.indexOf("export async function setSigninAlerts"));
  assert.equal(body.match(/return \{ error: PASSWORD_OR_CODE_WRONG \}/g)?.length, 2, "both the password and the code failures");
  assert.doesNotMatch(body, /Your password isn't right|That code didn't work/);
});
