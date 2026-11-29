import { test } from "node:test";
import assert from "node:assert/strict";
import { testDataDir } from "./test-db";

// Changing your email gives the same answer whether or not another account has the new address, so the form can't be
// used to find out who has an account. A taken address (any variant: case, trailing dot, full-width) stores nothing
// and gets no link; the confirm click checks again. Ops still sees the real reason.
// Accepted risk (Safety, 29 Nov): the taken path skips one UPDATE and one email, so it can answer slightly faster.
// The form sits behind the password step (stepUp) and its counters, which keep timing probes slow and few.
process.env.DATA_DIR = testDataDir("ft-email-change-same-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.RESEND_API_KEY;
delete process.env.VERCEL_ENV;

let n = 0;
async function make(email = `same${++n}@x.io`) {
  const { q } = await import("../src/lib/db");
  const t = Date.now();
  const handle = `same${++n}`;
  return (await q.get<{ id: number }>("INSERT INTO users (email, password_hash, name, handle, plan, tz, created_at, email_verified_at) VALUES (?, 'h', 'Ada Mensah', ?, 'free', 'UTC', ?, ?) RETURNING id", email, handle, t, t))!.id;
}
const pending = async (id: number) => {
  const { q } = await import("../src/lib/db");
  return (await q.get<{ pending_email: string | null; pending_email_token: string | null }>("SELECT pending_email, pending_email_token FROM users WHERE id = ?", id))!;
};
const mailsTo = async (to: string) => {
  const { q } = await import("../src/lib/db");
  return Number((await q.get<{ c: number }>("SELECT count(*) AS c FROM outbox WHERE lower(to_email) = ?", to))!.c);
};

test("a taken address and a free one get the same answer; the taken one stores nothing and gets no link", async () => {
  const { requestEmailChange } = await import("../src/lib/accounts");
  await make("taken@x.io");
  const a = await make();
  const b = await make();
  const takenAnswer = await requestEmailChange(a, "taken@x.io", "user");
  const freeAnswer = await requestEmailChange(b, "free-new@x.io", "user");
  assert.equal(takenAnswer, freeAnswer);
  assert.equal(takenAnswer, null);
  assert.deepEqual(await pending(a), { pending_email: null, pending_email_token: null });
  assert.equal((await pending(b)).pending_email, "free-new@x.io");
  assert.equal(await mailsTo("taken@x.io"), 0, "no confirm link to the taken address");
  assert.equal(await mailsTo("free-new@x.io"), 1);
});

test("trailing-dot, upper-case and full-width variants of a taken address count as taken", async () => {
  const { requestEmailChange } = await import("../src/lib/accounts");
  await make("held@x.io");
  for (const variant of ["held@x.io.", "HELD@X.IO", "ｈｅｌｄ＠ｘ．ｉｏ", " held@x.io.. "]) {
    const a = await make();
    assert.equal(await requestEmailChange(a, variant, "user"), null, variant);
    assert.deepEqual(await pending(a), { pending_email: null, pending_email_token: null }, variant);
  }
  assert.equal(await mailsTo("held@x.io"), 0);
});

test("a free variant is stored in its normal form", async () => {
  const { requestEmailChange } = await import("../src/lib/accounts");
  const a = await make();
  assert.equal(await requestEmailChange(a, "Ｎｅｗ.Person@X.io.", "user"), null);
  assert.equal((await pending(a)).pending_email, "new.person@x.io");
});

test("the current address is still told, taken or not", async () => {
  const { requestEmailChange } = await import("../src/lib/accounts");
  await make("told-taken@x.io");
  const a = await make("told-me@x.io");
  await requestEmailChange(a, "told-taken@x.io", "user");
  assert.equal(await mailsTo("told-me@x.io"), 1);
});

test("ops sees the real reason", async () => {
  const { requestEmailChange } = await import("../src/lib/accounts");
  await make("ops-taken@x.io");
  const a = await make();
  assert.equal(await requestEmailChange(a, "ops-taken@x.io.", "admin"), "Another account already uses that email.");
});

test("the confirm click refuses an address another account took since the request, in any variant", async () => {
  const { q } = await import("../src/lib/db");
  const { requestEmailChange, confirmEmailChange } = await import("../src/lib/accounts");
  const { hashToken } = await import("../src/lib/token-hash");
  const a = await make();
  assert.equal(await requestEmailChange(a, "race@x.io", "user"), null);
  // Simulate a pending variant stored before the normalised check existed, and the plain address taken since.
  const token = "t".repeat(32);
  await q.run("UPDATE users SET pending_email = ?, pending_email_token = ? WHERE id = ?", "race@x.io.", hashToken(token), a);
  await make("race@x.io");
  assert.equal(await confirmEmailChange(token, a), null);
  const row = (await q.get<{ email: string }>("SELECT email FROM users WHERE id = ?", a))!;
  assert.notEqual(row.email, "race@x.io.");
  assert.notEqual(row.email, "race@x.io");
});

test("the confirm click writes the canonical email, even from a pending value stored before normalising", async () => {
  const { q } = await import("../src/lib/db");
  const { confirmEmailChange } = await import("../src/lib/accounts");
  const { hashToken } = await import("../src/lib/token-hash");
  const a = await make();
  const token = "c".repeat(32);
  await q.run("UPDATE users SET pending_email = ?, pending_email_token = ?, pending_email_at = ? WHERE id = ?", "Canon.Me@X.io.", hashToken(token), Date.now(), a);
  const r = await confirmEmailChange(token, a);
  assert.equal(r?.to, "canon.me@x.io");
  assert.equal((await q.get<{ email: string }>("SELECT email FROM users WHERE id = ?", a))!.email, "canon.me@x.io");
});
