import { test } from "node:test";
import assert from "node:assert/strict";
import { testDataDir } from "./test-db";
import { form, inRequest } from "./request-scope";
import { agreeTerms } from "./agree-terms";

// Requests whose fields aren't the text or number a form or the app sends: every route answers as it does for a wrong
// value, and spends the same limits.
process.env.DATA_DIR = testDataDir("ft-request-fields-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
for (const k of ["DATABASE_URL", "S3_BUCKET", "SCAN_URL", "RESEND_API_KEY", "VERCEL_ENV", "ADMIN_EMAILS", "TURNSTILE_SECRET_KEY"]) delete process.env[k];
// Nothing here reaches the network.
globalThis.fetch = (async () => {
  throw new Error("offline");
}) as never;

const ODD: unknown[] = [{ toString: 1, valueOf: 1 }, [[{ toString: 1 }]], "a\u0000b"];
const DEVICE = "d".repeat(32);
const PASSWORD = "a Long-enough pass 42";
type Post = (req: Request, ctx: never) => Promise<Response>;

let serial = 0;
/** A request from a new connection, and what it left in the limits. */
async function ask(run: () => Promise<unknown>) {
  const { q } = await import("../src/lib/db");
  await q.run("DELETE FROM rate_events");
  const answer = (await inRequest(new Map(), `198.51.100.${(serial++ % 250) + 1}`, run)).answer;
  const limits = await q.all<{ bucket: string; n: number }>("SELECT bucket, COUNT(*)::int AS n FROM rate_events GROUP BY bucket ORDER BY bucket");
  return { answer, limits };
}

async function post(POST: unknown, body: unknown, params: Record<string, string> = {}, headers: Record<string, string> = {}) {
  const req = new Request("http://localhost/x", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
  const { answer, limits } = await ask(() => (POST as Post)(req, { params: Promise.resolve(params) } as never));
  const res = answer as Response;
  const text = await res.text();
  return { status: res.status, error: text ? (JSON.parse(text) as { error?: string }).error : undefined, limits };
}

/** Each field in turn gets every odd value; the answer is the one for `wrong`, a text value that isn't right. */
async function sameAsWrong(POST: unknown, good: Record<string, unknown>, wrong: Record<string, unknown>, params?: Record<string, string>) {
  for (const [field, value] of Object.entries(wrong)) {
    const expected = await post(POST, { ...good, [field]: value }, params);
    assert.ok(expected.status < 500, `${field}: ${expected.status}`);
    for (const odd of ODD) assert.deepEqual(await post(POST, { ...good, [field]: odd }, params), expected, `${field} ${JSON.stringify(odd)}`);
  }
}

async function account(n: number, confirmed = true) {
  const { q, now } = await import("../src/lib/db");
  const { hashPassword } = await import("../src/lib/auth");
  const email = `fields${n}@example.test`;
  const id = Number((await q.get<{ id: number }>(
    "INSERT INTO users (email, password_hash, name, handle, plan, kind, tz, created_at, email_verified_at) VALUES (?, ?, 'F', ?, 'pro', 'dj', 'UTC', ?, ?) RETURNING id",
    email, await hashPassword(PASSWORD), `fields${n}`, now(), confirmed ? now() : null,
  ))!.id);
  const col = (await q.get<{ id: number }>("INSERT INTO collections (user_id, name, created_at) VALUES (?, 'Open', ?) RETURNING id", id, now()))!.id;
  await q.run("UPDATE users SET active_collection_id = ? WHERE id = ?", col, id);
  return { id, email };
}

test("app sign-in: an odd email, password or code is a wrong one, and counts as one", async () => {
  const { POST } = await import("../src/app/api/v1/auth/login/route");
  const { q } = await import("../src/lib/db");
  const u = await account(1);
  const good = { email: u.email, password: PASSWORD, deviceId: DEVICE, device: "phone" };
  assert.equal((await post(POST, good)).status, 200);
  await sameAsWrong(POST, good, { email: "nope", password: "nope" });
  // These two change nothing about who gets in.
  for (const odd of ODD) {
    assert.equal((await post(POST, { ...good, humanToken: odd })).status, 200);
    assert.equal((await post(POST, { ...good, device: odd })).status, 200);
  }
  // With two-step on, an odd code is no code.
  await q.run("UPDATE users SET totp_enabled_at = 1, totp_secret = ? WHERE id = ?", (await import("../src/lib/totp")).sealSecret("JBSWY3DPEHPK3PXP", process.env.APP_SECRET!), u.id);
  await sameAsWrong(POST, good, { code: "" });
});

test("app sign-in by emailed code: odd fields answer and count as wrong ones", async () => {
  const code = await import("../src/app/api/v1/auth/code/route");
  const check = await import("../src/app/api/v1/auth/code/verify/route");
  const u = await account(2);
  await sameAsWrong(code.POST, { email: u.email, deviceId: DEVICE }, { email: "nope", humanToken: "" });
  await sameAsWrong(check.POST, { email: u.email, deviceId: DEVICE, pass: "p", code: "000000" }, { email: "nope", pass: "nope", code: "nope" });
  await sameAsWrong(check.POST, { ticket: "t", code: "000000" }, { ticket: "nope", code: "nope" });
});

test("app email confirmation, refresh and sign-up: odd fields answer and count as wrong ones", async () => {
  const verify = await import("../src/app/api/v1/auth/verify/route");
  const refresh = await import("../src/app/api/v1/auth/refresh/route");
  const signup = await import("../src/app/api/v1/auth/signup/route");
  const { q, now } = await import("../src/lib/db");
  const u = await account(3, false);
  await sameAsWrong(verify.POST, { email: u.email, deviceId: DEVICE, code: "000000" }, { email: "nope", code: "nope" });
  await sameAsWrong(refresh.POST, {}, { refreshToken: "nope" });
  const person = { agree: true, deviceId: DEVICE, email: "new@example.test", firstName: "New", lastName: "One", handle: "newone", name: "New One", password: PASSWORD, tz: "UTC" };
  await sameAsWrong(signup.POST, person, { email: "nope" });
  await q.run("INSERT INTO switches (key, on_, rule, updated_at) VALUES ('open_signup', 1, NULL, ?) ON CONFLICT (key) DO UPDATE SET on_ = 1", now());
  await sameAsWrong(signup.POST, person, { email: "", handle: "", password: "" });
  for (const field of ["firstName", "lastName", "name", "tz"])
    for (const odd of ODD) assert.ok((await post(signup.POST, { ...person, [field]: odd })).status < 500, field);
});

test("the sender's emailed code: an odd or empty request gets the usual answer", async () => {
  const { POST } = await import("../src/app/api/sender-code/route");
  for (const body of [null, [], "x", 7]) assert.deepEqual(await post(POST, body), await post(POST, {}));
  await sameAsWrong(POST, { action: "send", email: "s@example.test" }, { email: "nope" });
  await sameAsWrong(POST, { action: "check", email: "s@example.test", code: "000000" }, { email: "nope", code: "nope" });
});

test("sending a track: an odd or empty request gets the usual answer", async () => {
  const { POST } = await import("../src/app/api/submit/[handle]/route");
  await account(4);
  const p = { handle: "fields4" };
  for (const body of [null, [], "x", 7]) assert.deepEqual(await post(POST, body, p), await post(POST, {}, p));
  const good = {
    name: "S", email: "s@example.test", title: "T", artist: "A", genre: "House", mix_status: "mastered", release_status: "unsigned", ai_use: "none",
    rights: true, fileName: "t.wav", size: 16044, release: { id: "r".repeat(20), title: "EP", artist: "A", kind: "ep" },
  };
  await sameAsWrong(POST, good, { size: "nope", track_no: "nope" }, p);
  const expected = await post(POST, good, p);
  for (const kind of ODD) assert.deepEqual(await post(POST, { ...good, release: { ...good.release, kind } }, p), expected);
});

test("stems: an odd or empty request gets the usual answer", async () => {
  const start = await import("../src/app/api/stems/[token]/route");
  const finish = await import("../src/app/api/stems/[token]/complete/route");
  const p = { token: "unknown-token" };
  for (const { POST } of [start, finish]) for (const body of [null, [], "x", 7]) assert.deepEqual(await post(POST, body, p), await post(POST, {}, p));
  await sameAsWrong(start.POST, { fileName: "a.wav", size: 10 }, { fileName: "nope", size: "nope" }, p);
  await sameAsWrong(finish.POST, {}, { uploadId: "nope" }, p);
});

test("timings and visits: odd values are left out, the rest is kept", async () => {
  const { q } = await import("../src/lib/db");
  const tap = await import("../src/app/api/tap-speed/route");
  const visit = await import("../src/app/api/visit/route");
  const page = { host: "localhost", origin: "http://localhost", "sec-fetch-site": "same-origin", "user-agent": "Mozilla/5.0" };
  for (const odd of ODD) {
    await q.run("DELETE FROM tap_timings");
    const item = { kind: "tap", path: "/", target: "Play", ms: 5 };
    assert.equal((await post(tap.POST, { device: odd, browser: odd, items: [{ ...item, target: odd }, { ...item, ms: odd }, item] })).status, 204);
    assert.deepEqual(await q.all("SELECT device, browser, ms FROM tap_timings"), [{ device: "", browser: "", ms: 5 }, { device: "", browser: "", ms: 5 }]);
    await q.run("DELETE FROM visit_counts");
    assert.equal((await post(visit.POST, { kind: "visit", path: "/", device: odd, ref: odd, utm: odd }, {}, page)).status, 204);
    assert.equal(await q.count("SELECT COUNT(*) AS n FROM visit_counts"), 1, "the visit is counted");
  }
});

test("links with a token: anything but a real token is an unknown link", async () => {
  const f = form({ password: PASSWORD, confirm: PASSWORD, code: "000000", email: "s@example.test", agree: "on" });
  const receipt = await import("../src/app/receipt/[token]/actions");
  const share = await import("../src/app/c/[token]/actions");
  const actions: Record<string, (t: string) => Promise<unknown>> = {
    noThanks: (await import("../src/app/waitlist/no-thanks/actions")).noThanks,
    checkHandle: (await import("../src/app/waitlist/actions")).checkHandle,
    confirmReopen: (await import("../src/app/sent/reopen/[token]/actions")).confirmReopen,
    confirmNewsletter: (await import("../src/app/newsletter/confirm/[token]/actions")).confirmNewsletter,
    leaveNewsletter: (await import("../src/app/newsletter/unsubscribe/[token]/actions")).leaveNewsletter,
    stopSharing: receipt.stopSharing,
    requestReceiptCode: receipt.requestReceiptCode,
    verifyReceiptCode: (t) => receipt.verifyReceiptCode(t, null, f),
    resetPassword: async (t) => (await import("../src/app/(auth)/actions")).resetPassword(t, undefined, f),
    sendCode: (t) => share.sendCode(t, null as never, f),
    checkCode: (t) => share.checkCode(t, null as never, f),
    acceptNotice: (t) => share.acceptNotice(t, null as never, f),
    askToJoin: (t) => share.askToJoin(t, null as never, f),
  };
  const failed: string[] = [];
  for (const [name, action] of Object.entries(actions)) {
    const expected = await ask(() => action(name === "checkHandle" ? "!" : "unknown"));
    for (const odd of ODD) {
      // "a\0b" is the handle "ab" once cleaned, as today.
      if (name === "checkHandle" && typeof odd === "string") continue;
      try {
        assert.deepEqual(await ask(() => action(odd as string)), expected);
      } catch (e) {
        failed.push(`${name} ${JSON.stringify(odd)}: ${String((e as Error).message).split("\n")[0]}`);
      }
    }
  }
  assert.deepEqual(failed, []);
});

/** As post(), for a browser signed in on the website. */
async function webPost(POST: unknown, jar: Map<string, string>, body: unknown, params: Record<string, string> = {}) {
  const { q } = await import("../src/lib/db");
  await q.run("DELETE FROM rate_events");
  const req = new Request("http://localhost/x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const res = (await inRequest(jar, "198.51.100.9", () => (POST as Post)(req, { params: Promise.resolve(params) } as never), { dropAfter: true })).answer as Response;
  return { status: res.status, error: ((await res.json()) as { error?: string }).error };
}

test("signed in on the website: an odd field in an upload's details is a wrong one", async () => {
  const { q } = await import("../src/lib/db");
  const { createSession } = await import("../src/lib/auth");
  const own = await import("../src/app/api/collections/[id]/upload/route");
  const music = await import("../src/app/api/music/upload/route");
  const u = await account(5);
  await agreeTerms(u.id);
  const jar = new Map<string, string>();
  await inRequest(jar, "198.51.100.9", () => createSession(u.id));
  const id = String((await q.get<{ id: number }>("SELECT id FROM collections WHERE user_id = ?", u.id))!.id);
  const good = { fileName: "a.wav", size: 16044, title: "T", artist: "A", genre: "House", rights: true };
  const finish = await import("../src/app/api/music/upload/complete/route");
  for (const body of [null, [], "x", 7]) assert.deepEqual(await webPost(finish.POST, jar, body), await webPost(finish.POST, jar, {}));
  for (const [POST, params, extra] of [[own.POST, { id }, {}], [music.POST, {}, { folderId: "nope" }]] as const) {
    for (const body of [null, [], "x", 7]) assert.deepEqual(await webPost(POST, jar, body, params), await webPost(POST, jar, {}, params));
    for (const [field, value] of Object.entries({ fileName: "nope", size: "nope", title: "", artist: "", genre: "", ...extra })) {
      const expected = await webPost(POST, jar, { ...good, [field]: value }, params);
      assert.ok(expected.status < 500, `${field}: ${expected.status}`);
      for (const odd of ODD) assert.deepEqual(await webPost(POST, jar, { ...good, [field]: odd }, params), expected, `${field} ${JSON.stringify(odd)}`);
    }
  }
});

test("signed in on the website: a listen or an analysis with an empty body is a blank one", async () => {
  const { q, now } = await import("../src/lib/db");
  const { createSession } = await import("../src/lib/auth");
  const listened = await import("../src/app/api/tracks/[id]/listened/route");
  const analysis = await import("../src/app/api/tracks/[id]/analysis/route");
  const u = await account(7);
  await agreeTerms(u.id);
  const jar = new Map<string, string>();
  await inRequest(jar, "198.51.100.9", () => createSession(u.id));
  const sender = (await q.get<{ id: number }>("INSERT INTO senders (user_id, name, email, created_at) VALUES (?, 'S', 'fields-sender@example.test', ?) RETURNING id", u.id, now()))!.id;
  const track = (await q.get<{ id: number }>(
    "INSERT INTO tracks (user_id, sender_id, title, artist, token, file_key, original_name, mime, size, created_at) VALUES (?, ?, 'T', 'A', 'tok-fields', 'audio/fields.wav', 'f.wav', 'audio/wav', 1, ?) RETURNING id",
    u.id, sender, now(),
  ))!.id;
  const params = { id: String(track) };
  for (const body of [null, [], "x", 7]) {
    assert.deepEqual(await webPost(listened.POST, jar, body, params), { status: 400, error: "Bad request" });
    assert.equal((await webPost(analysis.POST, jar, body, params)).status, 200);
  }
  assert.deepEqual(await q.get("SELECT peaks, duration, bpm FROM tracks WHERE id = ?", track), { peaks: null, duration: null, bpm: null }, "nothing was filled in");
});

test("signed in with the app: an odd link name, code or token is a wrong one", async () => {
  const { q, now } = await import("../src/lib/db");
  const { issueAppSession } = await import("../src/lib/app-auth");
  const sends = await import("../src/app/api/v1/sends/route");
  const finish = await import("../src/app/api/v1/sends/complete/route");
  const remove = await import("../src/app/api/v1/me/delete/route");
  const logout = await import("../src/app/api/v1/auth/logout/route");
  const u = await account(6);
  await agreeTerms(u.id);
  await q.run("INSERT INTO switches (key, on_, rule, updated_at) VALUES ('send_music', 1, NULL, ?) ON CONFLICT (key) DO UPDATE SET on_ = 1", now());
  const bearer = async () => ({ authorization: `Bearer ${(await issueAppSession(u.id, "test")).accessToken}` });
  const auth = await bearer();
  for (const { POST } of [sends, finish]) {
    const expected = await post(POST, { to: "no-such-link" }, {}, auth);
    assert.equal(expected.status, 404);
    for (const to of ODD) assert.deepEqual(await post(POST, { to }, {}, auth), expected);
  }
  // A listen with anything but an object for its body is a blank one.
  const listened = await import("../src/app/api/v1/tracks/[id]/listened/route");
  for (const body of [null, [], "x", 7]) {
    const r = await post(listened.POST, body, { id: "1" }, auth);
    assert.deepEqual([r.status, r.error], [400, "Choose play or beat."], JSON.stringify(body));
  }
  for (const refreshToken of ODD) assert.equal((await post(logout.POST, { refreshToken }, {}, await bearer())).status, 200);
  await q.run("UPDATE users SET totp_enabled_at = 1, totp_secret = ? WHERE id = ?", (await import("../src/lib/totp")).sealSecret("JBSWY3DPEHPK3PXP", process.env.APP_SECRET!), u.id);
  const ask = async (code: unknown) => post(remove.POST, { confirm: "DELETE FLOORTEST", code }, {}, await bearer());
  const expected = await ask("");
  assert.equal(expected.status, 403);
  for (const code of ODD) assert.deepEqual(await ask(code), expected);
  assert.ok(await q.get("SELECT 1 FROM users WHERE id = ? AND deletion_requested_at IS NULL AND suspended_at IS NULL", u.id), "the account is untouched");
});
