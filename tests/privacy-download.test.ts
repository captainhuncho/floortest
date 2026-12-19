import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { testDataDir } from "./test-db";
// Gives server code the server build of next/navigation, as Next's bundler does.
import "./request-scope";

// The copy of someone's data that the super admin downloads for a privacy request (board #599). Throwaway database and
// secret, set before the app's modules load.
process.env.DATA_DIR = testDataDir("ft-privacy-download-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
process.env.ADMIN_EMAILS = "boss@ops.test";
delete process.env.DATABASE_URL;

const headersStub = pathToFileURL(path.join(__dirname, "stubs/next-headers.mjs")).href;
registerHooks({ resolve: (specifier, context, next) => (specifier === "next/headers" ? { url: headersStub, shortCircuit: true } : next(specifier, context)) });

const t = Date.now();
const jar = () => ((globalThis as { testCookies?: Map<string, string> }).testCookies ??= new Map());

async function account(name: string) {
  const { q } = await import("../src/lib/db");
  const r = await q.get<{ id: number }>(
    "INSERT INTO users (email, password_hash, name, handle, plan, kind, tz, email_verified_at, totp_enabled_at, created_at) VALUES (?, 'h', ?, ?, 'free', 'dj', 'UTC', ?, ?, ?) RETURNING id",
    `${name}@ops.test`, name, name, t, t, t,
  );
  return r!.id;
}

/** Signs this test's browser in to ops as `id`, or out. */
async function opsAs(id: number | null) {
  jar().clear();
  if (id) await (await import("../src/lib/ops")).createOpsSession(id);
}

async function download(fields: Record<string, string>) {
  const { POST } = await import("../src/app/api/admin/data/route");
  return POST(new Request("https://ops.example/api/admin/data", { method: "POST", body: new URLSearchParams(fields) }));
}

const logged = async () => {
  const { q } = await import("../src/lib/db");
  return q.all<{ action: string; target: string; detail: string }>("SELECT action, target, detail FROM admin_log ORDER BY id");
};

let boss = 0;
test("signed out of ops: sent to the sign-in page, with no file and nothing logged", async () => {
  boss = await account("boss");
  await opsAs(null);
  const res = await download({ email: "ada@mail.test" });
  assert.equal(res.status, 303, "303, so the form isn't sent on to the sign-in page");
  assert.equal(res.headers.get("location"), "/ops-login");
  assert.equal(await res.text(), "");
  assert.deepEqual(await logged(), []);
});

test("an account that isn't staff, and staff without the super role, get no file", async () => {
  const { q } = await import("../src/lib/db");
  const outsider = await account("outsider");
  await opsAs(outsider);
  await assert.rejects(download({ email: "ada@mail.test" }), /NEXT_HTTP_ERROR_FALLBACK;404|NEXT_NOT_FOUND/);

  const { ROLE_PERMS } = await import("../src/lib/ops-perms");
  for (const role of Object.keys(ROLE_PERMS)) {
    const id = await account(`staff${role.toLowerCase().replace(/[^a-z]/g, "")}`);
    await q.run("INSERT INTO ops_members (user_id, role, created_at) VALUES (?, ?, ?)", id, role, t);
    await opsAs(id);
    const res = await download({ email: "ada@mail.test" });
    assert.equal(res.status, 303, `${role}: 303, so the form isn't sent on to the next page`);
    assert.equal(res.headers.get("location"), "/admin/no-access", role);
    assert.equal(await res.text(), "");
  }
  const log = await logged();
  assert.equal(log.length, Object.keys(ROLE_PERMS).length);
  assert.ok(log.every((l) => l.action === "denied"), "each refusal is logged");
});

test("the file holds that person's data and nobody else's, says nothing of a receiver's decision, and is logged", async () => {
  const { q } = await import("../src/lib/db");
  const dj = await account("djreceiver");
  const c = (await q.get<{ id: number }>("INSERT INTO collections (user_id, name, created_at) VALUES (?, 'Inbox', ?) RETURNING id", dj, t))!.id;
  for (const who of ["ada", "femi"]) {
    const s = (await q.get<{ id: number }>("INSERT INTO senders (user_id, email, name, created_at) VALUES (?, ?, ?, ?) RETURNING id", dj, `${who}@mail.test`, `${who} name`, t))!.id;
    await q.run(
      "INSERT INTO tracks (user_id, sender_id, collection_id, title, artist, message, token, file_key, original_name, mime, size, decision, deleted_at, created_at) VALUES (?,?,?,?,'A',?,?,?,'t.wav','audio/wav',1,'passed',?,?)",
      dj, s, c, `${who} track`, `${who} message`, `tok-${who}`, `audio/${who}.wav`, t, t,
    );
    await q.run("INSERT INTO contact_messages (name, email, topic, message, created_at) VALUES (?, ?, 'Other', ?, ?)", who, `${who}@mail.test`, `${who} wrote in`, t);
  }
  await opsAs(boss);
  const before = (await logged()).length;
  const res = await download({ email: " Ada@Mail.test " });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "private, no-store");
  assert.equal(res.headers.get("content-disposition"), 'attachment; filename="floortest-data-ada@mail.test.json"');
  const text = await res.text();
  for (const own of ["ada name", "ada track", "ada message", "ada wrote in"]) assert.ok(text.includes(own), own);
  for (const other of ["femi", "audio/ada.wav", "tok-ada", "passed", "decision", "deleted_at", "password", "totp"]) assert.ok(!text.includes(other), other);
  assert.deepEqual((await logged()).slice(before), [{ action: "exported data (privacy request)", target: "ad…@mail.test", detail: "" }], "one entry, the address shortened");
});

test("an account's own file has its details, without our number for it or staff's reason for a suspension", async () => {
  const { q } = await import("../src/lib/db");
  await q.run("UPDATE users SET suspended_at = ?, suspended_reason = 'someone complained' WHERE handle = 'djreceiver'", t);
  await opsAs(boss);
  const file = JSON.parse(await (await download({ email: "djreceiver@ops.test" })).text()) as { account: Record<string, unknown> };
  assert.equal(file.account.handle, "djreceiver");
  assert.equal(Number(file.account.suspended_at), t, "the date stays");
  assert.ok(!("id" in file.account) && !("suspended_reason" in file.account));
  assert.ok(!JSON.stringify(file).includes("someone complained"));
});

test("an address nobody has used gets the same answer: the same file with nothing in it", async () => {
  await opsAs(boss);
  const known = await download({ email: "ada@mail.test" });
  const unknown = await download({ email: "nobody@mail.test" });
  assert.equal(unknown.status, known.status);
  const a = JSON.parse(await known.text()) as Record<string, unknown>;
  const b = JSON.parse(await unknown.text()) as Record<string, unknown>;
  assert.deepEqual(Object.keys(b), Object.keys(a), "the same parts, in the same order");
  const empty = (v: unknown): boolean => v === null || (Array.isArray(v) ? v.length === 0 : typeof v === "object" && Object.values(v).every(empty));
  for (const [key, value] of Object.entries(b)) if (key !== "email" && key !== "exported_at") assert.ok(empty(value), key);
});

test("no address, a bad one or an oversized form: refused, nothing looked up or logged", async () => {
  await opsAs(boss);
  const before = (await logged()).length;
  for (const email of ["", "nobody", "a\0b@mail.test", `${"a".repeat(200)}@mail.test`]) {
    assert.equal((await download({ email })).status, 400, JSON.stringify(email.slice(0, 20)));
  }
  assert.equal((await download({ email: "a".repeat(5000) + "@mail.test" })).status, 413);
  assert.equal((await logged()).length, before);
});

test("the address is only ever posted, and the route has no GET", async () => {
  assert.ok(!("GET" in (await import("../src/app/api/admin/data/route"))));
  const page = fs.readFileSync(path.join(__dirname, "../src/app/admin/privacy/page.tsx"), "utf8");
  assert.match(page, /<form action="\/api\/admin\/data" method="post">/);
  assert.doesNotMatch(page, /api\/admin\/data\?/);
});
