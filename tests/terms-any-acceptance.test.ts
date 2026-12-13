import { test } from "node:test";
import assert from "node:assert/strict";
import { testDataDir } from "./test-db";
import { inRequest } from "./request-scope";

// Changed Terms aren't pushed to people until the owner says (owner, 12 Dec, board #549). With the "terms_reaccept"
// switch off, anyone who accepted any version keeps going, and only people who never accepted are asked. With it on,
// people are asked unless they ever ticked the exact text in force: A, then B, then A served is not asked.
// Same answer for accounts, senders and the app.
process.env.DATA_DIR = testDataDir("ft-terms-any-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.RESEND_API_KEY;
delete process.env.VERCEL_ENV;
delete process.env.ADMIN_EMAILS;

let n = 0;
async function user() {
  const { q, now } = await import("../src/lib/db");
  n++;
  return Number((await q.get<{ id: number }>(
    "INSERT INTO users (email, password_hash, name, handle, plan, kind, tz, created_at, email_verified_at) VALUES (?, 'h', ?, ?, 'free', 'dj', 'UTC', ?, ?) RETURNING id",
    `any${n}@example.test`, `Any ${n}`, `termsany${n}`, now(), now(),
  ))!.id);
}

/** Two archived Terms texts, A and B, and a way to serve either as the Terms in force. */
async function texts() {
  const { termsBody, termsHash, archiveTerms } = await import("../src/lib/terms-record");
  const make = async (word: string) => {
    const body = termsBody("Terms of Use", `1 ${word} 2026`, [["Section", [`Wording ${word} ${n++}.`]]]);
    const t = { version: `1 ${word} 2026`, hash: termsHash(body), body };
    assert.equal(await archiveTerms(t), true);
    return t;
  };
  return { A: await make("March"), B: await make("April") };
}

async function reaccept(on: boolean) {
  const { q, now } = await import("../src/lib/db");
  const { setSwitch } = await import("../src/lib/switches");
  const admin = Number((await q.get<{ id: number }>(
    "INSERT INTO users (email, password_hash, name, handle, plan, kind, tz, created_at) VALUES (?, 'h', 'Admin', ?, 'free', 'label', 'UTC', ?) RETURNING id",
    `admin${n}@example.test`, `termsadmin${n++}`, now(),
  ))!.id);
  await setSwitch("terms_reaccept", on, admin);
}

async function serve(t: { version: string; hash: string; body: string }) {
  const { termsSource, forgetTerms } = await import("../src/lib/terms-record");
  termsSource.read = async () => t;
  forgetTerms();
}

const req = (token: string, body?: unknown) =>
  new Request("http://localhost/api/v1/terms", {
    method: body === undefined ? "GET" : "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const run = async (fn: () => Promise<Response>) => (await inRequest(new Map(), "203.0.113.62", fn)).answer as Response;

test("terms_reaccept is off on a fresh database: no row, no migration, the code default", async () => {
  const { q } = await import("../src/lib/db");
  const { switchOn } = await import("../src/lib/switches");
  assert.equal(await q.count("SELECT COUNT(*) AS n FROM switches WHERE key = 'terms_reaccept'"), 0);
  assert.equal(await switchOn("terms_reaccept"), false);
});

test("switch on: an account that ticked A, then B, isn't asked when A is served again; one that only ticked B is", async () => {
  const { q } = await import("../src/lib/db");
  const { needsTermsTick, recordAcceptance } = await import("../src/lib/terms-record");
  const { A, B } = await texts();
  const both = await user();
  const onlyB = await user();
  await recordAcceptance({ userId: both, email: "both@example.test" }, "Both", A);
  await recordAcceptance({ userId: both, email: "both@example.test" }, "Both", B);
  await recordAcceptance({ userId: onlyB, email: "onlyb@example.test" }, "Only B", B);
  await serve(A);
  await reaccept(true);
  assert.equal(await needsTermsTick({ userId: both }), false, "A was ticked before: not asked");
  assert.equal(await needsTermsTick({ userId: onlyB }), true, "never ticked A: asked");
  const again = await recordAcceptance({ userId: both, email: "both@example.test" }, "Both", A);
  assert.equal(again.added, false, "ticking A again adds no row and no copy");
  assert.equal(await q.count("SELECT COUNT(*) AS n FROM terms_acceptances WHERE user_id = ?", both), 2);
  assert.equal(await needsTermsTick({ userId: await user() }), true, "someone with nothing recorded is asked");
  await reaccept(false);
});

test("switch off: anyone who accepted any version isn't asked after the text changes; a new account accepts the current text", async () => {
  const { q } = await import("../src/lib/db");
  const { needsTermsTick, recordAcceptance, currentTerms } = await import("../src/lib/terms-record");
  const { A, B } = await texts();
  const old = await user();
  await recordAcceptance({ userId: old, email: "old@example.test" }, "Old", A);
  await serve(B);
  assert.equal(await needsTermsTick({ userId: old }), false, "accepted A, B is served: not asked");
  assert.equal(await q.count("SELECT COUNT(*) AS n FROM terms_acceptances WHERE user_id = ?", old), 1, "no row is added for them");
  const fresh = await user();
  assert.equal(await needsTermsTick({ userId: fresh }), true, "never accepted: asked");
  const { row, added } = await recordAcceptance({ userId: fresh, email: "fresh@example.test" }, "Fresh", await currentTerms());
  assert.equal(added, true);
  assert.equal(row.hash, B.hash, "a new account's row stores the text in force");
  assert.equal(row.version, B.version);
  const stored = await q.get<{ body: string }>("SELECT body FROM terms_versions WHERE hash = ?", row.hash);
  assert.equal(stored?.body, B.body, "and points at that exact text");
  assert.equal(await needsTermsTick({ userId: fresh }), false);
  assert.equal((await recordAcceptance({ userId: fresh, email: "fresh@example.test" }, "Fresh", B)).added, false, "no duplicate row");
});

test("senders: switch off, any earlier tick counts; switch on, A-B-A isn't asked and the form says Updated only to one that never ticked A", async () => {
  const { needsTermsTick, recordAcceptance, senderTermsState } = await import("../src/lib/terms-record");
  const { A, B } = await texts();
  await recordAcceptance({ email: "sender-both@example.test" }, "S", A);
  await recordAcceptance({ email: "sender-both@example.test" }, "S", B);
  await recordAcceptance({ email: "sender-onlyb@example.test" }, "S", B);
  await serve(A);
  assert.equal((await senderTermsState("sender-onlyb@example.test")).termsNeeded, false, "switch off: an earlier tick counts");
  assert.equal((await senderTermsState("sender-new@example.test")).termsNeeded, true, "switch off: a new sender still ticks");
  await reaccept(true);
  assert.equal(await needsTermsTick({ email: "sender-both@example.test" }), false);
  assert.deepEqual(await senderTermsState("sender-both@example.test"), { termsNeeded: false, sharingAgreed: true, termsUpdated: false, termsVersion: A.version, termsHash: A.hash });
  const onlyB = await senderTermsState("sender-onlyb@example.test");
  assert.equal(onlyB.termsNeeded, true);
  assert.equal(onlyB.termsUpdated, true, "ticked other text: the form says Updated");
  assert.equal((await senderTermsState("sender-new@example.test")).termsUpdated, false, "a first send isn't an update");
  await reaccept(false);
});

test("one person's tick of A never counts for another, by account or by email", async () => {
  const { needsTermsTick, recordAcceptance } = await import("../src/lib/terms-record");
  const { A } = await texts();
  const a = await user();
  const b = await user();
  await recordAcceptance({ userId: a, email: "owner-a@example.test" }, "A", A);
  await recordAcceptance({ email: "sender-a2@example.test" }, "S", A);
  await serve(A);
  assert.equal(await needsTermsTick({ userId: a }), false);
  assert.equal(await needsTermsTick({ userId: b }), true);
  assert.equal(await needsTermsTick({ email: "owner-a@example.test" }), true, "an account's tick isn't a sender tick for its email");
  assert.equal(await needsTermsTick({ email: "sender-b2@example.test" }), true);
});

test("the app gets the same answer: switch off, only B isn't needed; switch on, A-B-A isn't needed and only B is needed and changed", async () => {
  const { recordAcceptance } = await import("../src/lib/terms-record");
  const { issueAppSession } = await import("../src/lib/app-auth");
  const terms = await import("../src/app/api/v1/terms/route");
  const { A, B } = await texts();
  const both = await user();
  const onlyB = await user();
  await recordAcceptance({ userId: both, email: "app-both@example.test" }, "Both", A);
  await recordAcceptance({ userId: both, email: "app-both@example.test" }, "Both", B);
  await recordAcceptance({ userId: onlyB, email: "app-onlyb@example.test" }, "Only B", B);
  await serve(A);
  const ask = async (id: number) => (await (await run(async () => terms.GET(req((await issueAppSession(id, "test")).accessToken)))).json()) as Record<string, unknown>;
  const off = await ask(onlyB);
  assert.equal(off.needed, false, "switch off: an earlier tick counts");
  assert.equal(off.changed, false);
  assert.equal((await ask(await user())).needed, true, "switch off: a new account still ticks");
  await reaccept(true);
  const a = await ask(both);
  assert.equal(a.needed, false);
  assert.equal(a.changed, false);
  assert.equal(a.hash, A.hash);
  const b = await ask(onlyB);
  assert.equal(b.needed, true);
  assert.equal(b.changed, true);
  await reaccept(false);
});

test("the app's tick: the hash it was shown is recorded once; a stale hash is refused and records nothing", async () => {
  const { q } = await import("../src/lib/db");
  const { issueAppSession } = await import("../src/lib/app-auth");
  const terms = await import("../src/app/api/v1/terms/route");
  const { A, B } = await texts();
  await serve(A);
  const id = await user();
  const { accessToken } = await issueAppSession(id, "test");
  const post = async (hash: string) => run(async () => terms.POST(req(accessToken, { tick: true, hash })));
  const stale = await post(B.hash);
  assert.equal(stale.status, 409);
  assert.equal(await q.count("SELECT COUNT(*) AS n FROM terms_acceptances WHERE user_id = ?", id), 0, "nothing recorded for a stale hash");
  assert.equal((await post(A.hash)).status, 200);
  assert.equal((await post(A.hash)).status, 200, "a second tick still answers ok");
  const rows = await q.all<{ hash: string; version: string }>("SELECT hash, version FROM terms_acceptances WHERE user_id = ?", id);
  assert.deepEqual(rows, [{ hash: A.hash, version: A.version }], "one row, for the text shown");
});
