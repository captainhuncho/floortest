import { test } from "node:test";
import assert from "node:assert/strict";
import { testDataDir } from "./test-db";
import { inRequest } from "./request-scope";

// Board #142: sign-up checks the link name before it looks up the email, so a taken link name gets the same answer
// whether or not the email already has an account, and sends the real owner no heads-up. Every sign-up (website
// password, Google, app) goes through createAccount, so this pins the order for all of them.
process.env.DATA_DIR = testDataDir("ft-signup-handle-order-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.RESEND_API_KEY;
delete process.env.VERCEL_ENV;

let n = 0;
let ipN = 0;
const freshIp = () => `198.51.100.${++ipN}`;

async function openSignup() {
  const { q } = await import("../src/lib/db");
  await q.run("INSERT INTO switches (key, on_, updated_at) VALUES ('open_signup', 1, ?) ON CONFLICT (key) DO UPDATE SET on_ = 1", Date.now());
}

async function existingUser() {
  const { q, now } = await import("../src/lib/db");
  n++;
  const email = `owner${n}@example.test`;
  const handle = `owner${n}`;
  await q.run(
    "INSERT INTO users (email, password_hash, name, handle, plan, kind, tz, created_at, email_verified_at) VALUES (?, 'h', ?, ?, 'free', 'dj', 'UTC', ?, ?)",
    email,
    `Owner ${n}`,
    handle,
    now(),
    now(),
  );
  return { email, handle };
}

async function signUp(email: string, handle: string) {
  const { createAccount } = await import("../src/lib/create-account");
  const form = new FormData();
  form.set("agree", "on");
  const a = { email, firstName: "Try", lastName: "Signup", handle, name: handle, passwordHash: "h", verified: false };
  return (await inRequest(new Map(), freshIp(), () => createAccount(form, a))).answer as { id: number } | { error: string };
}

async function notices(email: string) {
  const { q } = await import("../src/lib/db");
  // The heads-up is sent after the answer; give it time to land before counting.
  await new Promise((r) => setTimeout(r, 300));
  return Number((await q.get<{ n: number }>("SELECT COUNT(*) AS n FROM outbox WHERE to_email = ? AND subject LIKE 'Someone tried to sign up%'", email))!.n);
}

test("a taken link name gets the same answer whether or not the email has an account", async () => {
  await openSignup();
  const taken = await existingUser();
  const owner = await existingUser();
  const withAccount = await signUp(owner.email, taken.handle);
  const withoutAccount = await signUp(`nobody${++n}@example.test`, taken.handle);
  assert.deepEqual(withAccount, { error: "That link is taken." });
  assert.deepEqual(withoutAccount, withAccount, "the answer never tells the two emails apart");
  assert.equal(await notices(owner.email), 0, "no heads-up to the owner: the link name stopped it first");
});

test("with a free link name, an email that has an account gets the general answer and its owner a heads-up", async () => {
  await openSignup();
  const owner = await existingUser();
  const { TAKEN } = await import("../src/lib/create-account");
  assert.deepEqual(await signUp(owner.email, `fresh${++n}`), { error: TAKEN });
  assert.equal(await notices(owner.email), 1, "the heads-up path works here, so the zero above is real");
});
