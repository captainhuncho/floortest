import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { agreeTerms } from "./agree-terms";
import { stubBrowserParts } from "./browser-parts";
import { testDataDir } from "./test-db";
import { inRequest } from "./request-scope";

// The Send page and its full list show the signed-in person's own sends, on their own desk.
process.env.DATA_DIR = testDataDir("ft-send-own-desk-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.RESEND_API_KEY;
delete process.env.VERCEL_ENV;
process.env.ADMIN_EMAILS = "ops@example.test";

stubBrowserParts();

const IP = "203.0.113.97";
const T = Date.now() - 1_000_000;
type Jar = Map<string, string>;

async function person(name: string) {
  const { q } = await import("../src/lib/db");
  const id = Number((await q.get<{ id: number }>(
    "INSERT INTO users (email, password_hash, name, handle, plan, kind, tz, created_at, email_verified_at, totp_enabled_at) VALUES (?, 'h', ?, ?, 'team', 'dj', 'UTC', ?, ?, ?) RETURNING id",
    `${name}@example.test`, name, `owndesk${name}`, T, T, T,
  ))!.id);
  await agreeTerms(id);
  const jar: Jar = new Map();
  const { createSession } = await import("../src/lib/auth");
  await inRequest(jar, IP, () => createSession(id));
  return { id, jar };
}

/** One track from `from` to `desk`, and the receipt token it got. */
async function send(from: { id: number; email: string }, desk: number, title: string) {
  const { q } = await import("../src/lib/db");
  const { newReceiptToken, storeReceiptToken } = await import("../src/lib/receipt-token");
  const sender = (await q.get<{ id: number }>(
    "INSERT INTO senders (user_id, email, name, account_id, created_at, verified_at) VALUES (?, ?, 'S', ?, ?, ?) RETURNING id", desk, from.email, from.id, T, T,
  ))!.id;
  const id = (await q.get<{ id: number }>(
    "INSERT INTO tracks (user_id, sender_id, title, artist, file_key, original_name, mime, size, created_at) VALUES (?,?,?,'A','k','x.wav','audio/wav',1,?) RETURNING id", desk, sender, title, T + 1,
  ))!.id;
  const token = newReceiptToken();
  await q.tx((db) => storeReceiptToken(db, id, token));
  return token;
}

test("Send and its full list show your own sends, on your own desk", async () => {
  const { q } = await import("../src/lib/db");
  for (const key of ["teams", "send_music"]) await q.run("INSERT INTO switches (key, on_, updated_at) VALUES (?, 1, ?) ON CONFLICT (key) DO UPDATE SET on_ = 1", key, T);
  const [owner, admin, member, receiver] = [await person("olive"), await person("ada"), await person("mina"), await person("rex")];
  const ownerToken = await send({ id: owner.id, email: "olive@example.test" }, receiver.id, "Olive track");
  const adminToken = await send({ id: admin.id, email: "ada@example.test" }, receiver.id, "Ada track");
  const { setDesk } = await import("../src/lib/auth");
  const { default: Send } = await import("../src/app/dashboard/send/page");
  const { headers } = await import("next/headers");
  const { readMarker, READ_HEADER } = await import("../src/lib/read-marker");
  /** Opens the page as a browser does: a GET, with the proxy's read mark. */
  const open = (jar: Jar, params: { all?: string; people?: string }) => inRequest(jar, IP, async () => {
    ((await headers()) as Headers).set(READ_HEADER, readMarker());
    return Send({ searchParams: Promise.resolve(params) });
  }, { dropAfter: true });
  /** Everything the page sends, as text: what shows and what it hands to its client parts. */
  const page = async (jar: Jar, params: { all?: string; people?: string }) => {
    const { answer } = await open(jar, params);
    assert.ok(answer, "the page opens");
    return JSON.stringify(answer);
  };

  // Both people on their own desks.
  for (const params of [{}, { all: "1" }]) {
    for (const [who, title, token, other] of [[owner, "Olive track", ownerToken, "Ada track"], [admin, "Ada track", adminToken, "Olive track"]] as const) {
      const html = await page(who.jar, params);
      if (params.all) {
        assert.ok(html.includes(title) && html.includes(token), "their own send, with its receipt");
        assert.ok(html.includes('"receiver":"rex"'), "and who it went to");
        assert.ok(!html.includes("owndeskrex"), "the full list doesn't use their link name");
      } else {
        assert.ok(html.includes('"before":[{"handle":"owndeskrex","name":"rex"}],"ownDesk":true'), "Recent has who it went to");
        assert.ok(!html.includes(title) && !html.includes(token), "and nothing about the track");
      }
      assert.ok(!html.includes(other));
    }
  }
  // The people they've sent to: their own, and nothing of the other person's.
  for (const [who, title, other, otherToken] of [[owner, "Olive track", "Ada track", adminToken], [admin, "Ada track", "Olive track", ownerToken]] as const) {
    const html = await page(who.jar, { people: "1" });
    assert.ok(html.includes('"handle":"owndeskrex"') && html.includes('"receiver":"rex"') && html.includes(title), "their own recipient");
    assert.ok(!html.includes(other) && !html.includes(otherToken));
  }

  // On the team's desk.
  for (const [who, role] of [[admin, "admin"], [member, "member"]] as const) {
    await q.run("INSERT INTO account_members (account_id, user_id, role, created_at) VALUES (?, ?, ?, ?)", owner.id, who.id, role, T);
    await inRequest(who.jar, IP, () => setDesk(owner.id));
  }
  for (const params of [{}, { all: "1" }]) {
    const html = await page(admin.jar, params);
    for (const word of ["Olive track", ownerToken, "Ada track", adminToken, "owndeskrex", '"receiver":"rex"', '"name":"rex"', "Nothing sent yet", "0 tracks sent"]) assert.ok(!html.includes(word), word);
    assert.deepEqual(await open(member.jar, params), { redirect: "/dashboard/settings/team?denied=1" }, "Send is for the owner and A&R / Admins");
  }
  assert.ok((await page(admin.jar, {})).includes('"before":[],"ownDesk":false'), "and no line about people you send to");
  assert.deepEqual(await open(admin.jar, { people: "1" }), { redirect: "/dashboard/contacts" });
  assert.deepEqual(await open(member.jar, { people: "1" }), { redirect: "/dashboard/settings/team?denied=1" });

  // In a staff view the page opens and lists no sends.
  const { signViewAs, VIEW_AS_COOKIE } = await import("../src/lib/auth");
  const staff = await person("ops");
  const session = crypto.randomBytes(32).toString("hex");
  await q.run("INSERT INTO admin_sessions (token_hash, user_id, expires_at, created_at, last_seen_at) VALUES (?,?,?,?,?)", session, staff.id, Date.now() + 3_600_000, T, Date.now());
  const view: Jar = new Map([[VIEW_AS_COOKIE, signViewAs(staff.id, owner.id, session, process.env.APP_SECRET!)]]);
  for (const params of [{}, { all: "1" }]) {
    const html = await page(view, params);
    for (const word of ["Olive track", ownerToken, "owndeskrex", '"receiver":"rex"', '"name":"rex"', "Nothing sent yet", "0 tracks sent"]) assert.ok(!html.includes(word), `staff view: ${word}`);
  }
  const plain = await page(view, {});
  assert.ok(plain.includes("olive@example.test"), "it is the owner's desk that is open");
  assert.ok(plain.includes('"before":[],"ownDesk":true'), "with nobody under Recent, and the line their own desk shows");
  assert.deepEqual(await open(view, { people: "1" }), { redirect: "/dashboard/contacts" });

  // Nothing sent yet, on your own desk.
  assert.ok((await page(receiver.jar, { all: "1" })).includes("0 tracks sent"));
  assert.ok((await page(receiver.jar, { all: "1" })).includes("Nothing sent yet"));
});
