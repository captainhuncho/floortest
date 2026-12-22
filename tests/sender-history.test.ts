import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { testDataDir } from "./test-db";

// A throwaway local database for this test only, set before the app's modules load.
process.env.DATA_DIR = testDataDir("ft-sender-history-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;

test("a sender's history never says when a track left the desk", async () => {
  const { q } = await import("../src/lib/db");
  const { sentBy } = await import("../src/lib/sent");
  const t = Date.now();
  const DAY = 86_400_000;
  const user = async (handle: string) =>
    (await q.get<{ id: number }>("INSERT INTO users (email, password_hash, name, handle, plan, tz, created_at, email_verified_at) VALUES (?, 'h', ?, ?, 'pro', 'UTC', ?, ?) RETURNING id", `${handle}@x.io`, handle, handle, t, t))!.id;
  const receiver = await user("desk");
  const me = await user("me");
  const sender = (await q.get<{ id: number }>("INSERT INTO senders (user_id, email, name, account_id, created_at) VALUES (?, 'me@x.io', 'Me', ?, ?) RETURNING id", receiver, me, t))!.id;
  const track = (title: string, decision: string | null, decidedAt: number | null, created: number, deleted: number | null) =>
    q.run(
      "INSERT INTO tracks (user_id, sender_id, title, artist, token, file_key, original_name, mime, size, created_at, decision, decided_at, deleted_at) VALUES (?,?,?,'A',?,'k','x.wav','audio/wav',1,?,?,?,?)",
      receiver, sender, title, `tok-${title}`, created, decision, decidedAt, deleted,
    );
  // Not for me 31 days ago (removed after 30), and one undecided for 40 days (still on the desk).
  await track("passed", "passed", t - 31 * DAY, t - 32 * DAY, t - DAY);
  await track("waiting", null, null, t - 40 * DAY, null);
  const rows = await sentBy({ id: me, email: "me@x.io", email_verified_at: t - 50 * DAY });
  assert.equal(rows.length, 2);
  for (const r of rows) assert.equal("deleted_at" in r, false, "removal date is never returned");
  // The two rows differ only in which track they are (id, receipt token, title, when sent): nothing in them separates the
  // removed track from the waiting one.
  const strip = (r: Record<string, unknown>) => Object.fromEntries(Object.entries(r).filter(([k]) => !["id", "token", "token_sealed", "title", "created_at"].includes(k)));
  assert.deepEqual(strip(rows[0]), strip(rows[1]));
});

test("the Send page lists sends only for the person who sent them, on their own desk", async () => {
  const { q } = await import("../src/lib/db");
  const { ownSends } = await import("../src/lib/sent");
  const { receiptPath } = await import("../src/lib/receipt-token");
  const me = (await q.get<{ id: number }>("SELECT id FROM users WHERE handle = 'me'"))!.id;
  const owner = { id: me, actor_id: me, role: "owner" as const, email: "me@x.io", email_verified_at: 1 };
  const own = await ownSends(owner, false);
  assert.equal(own.length, 2, "the sender sees their own");
  assert.ok(own.every((r) => receiptPath(r)));
  // The desk's row with someone else at work on it, in every role, and a staff view.
  for (const role of ["admin", "member"] as const) assert.deepEqual(await ownSends({ ...owner, actor_id: me + 1000, role }, false), []);
  assert.deepEqual(await ownSends(owner, true), []);
  // The page has no other way to the list.
  const page = fs.readFileSync(new URL("../src/app/dashboard/send/page.tsx", import.meta.url), "utf8");
  assert.match(page, /ownSends\(user, !!view\)/);
  assert.doesNotMatch(page, /sentBy\(/);
});

/** An account that confirmed its address at `confirmed`, and a desk for it to send to. */
async function people() {
  const { q } = await import("../src/lib/db");
  const user = async (handle: string, email: string, confirmed: number) =>
    (await q.get<{ id: number }>("INSERT INTO users (email, password_hash, name, handle, plan, tz, created_at, email_verified_at) VALUES (?, 'h', ?, ?, 'pro', 'UTC', ?, ?) RETURNING id", email, handle, handle, confirmed, confirmed))!.id;
  const entry = async (desk: number, email: string, account: number | null, at: number) =>
    (await q.get<{ id: number }>("INSERT INTO senders (user_id, email, name, account_id, created_at, verified_at) VALUES (?, ?, 'S', ?, ?, ?) RETURNING id", desk, email, account, at, at))!.id;
  const send = async (desk: number, sender: number, title: string, at: number) => {
    const { newReceiptToken, storeReceiptToken } = await import("../src/lib/receipt-token");
    const id = (await q.get<{ id: number }>(
      "INSERT INTO tracks (user_id, sender_id, title, artist, file_key, original_name, mime, size, created_at) VALUES (?,?,?,'A','k','x.wav','audio/wav',1,?) RETURNING id", desk, sender, title, at,
    ))!.id;
    const token = newReceiptToken();
    await q.tx((db) => storeReceiptToken(db, id, token));
    return token;
  };
  return { q, user, entry, send };
}

/** What an account sees: each send's title and receipt token. */
async function history(id: number) {
  const { q } = await import("../src/lib/db");
  const { sentBy } = await import("../src/lib/sent");
  const { receiptToken } = await import("../src/lib/receipt-token");
  const me = (await q.get<{ id: number; email: string; email_verified_at: number | null }>("SELECT id, email, email_verified_at FROM users WHERE id = ?", id))!;
  return (await sentBy(me)).map((r) => [r.title, receiptToken(r)]);
}

test("only sends from the account's own address, linked to it or to no one, since it confirmed the address", async () => {
  const { user, entry, send, q } = await people();
  const t = Date.now() - 1_000_000;
  const me = await user("mine", "Mine@y.io", t);
  const other = await user("other", "other@y.io", t);
  const [a, b, c, e] = [await user("deska", "a@y.io", t), await user("deskb", "b@y.io", t), await user("deskc", "c@y.io", t), await user("deske", "e@y.io", t)];
  const linked = await entry(a, "mine@y.io", me, t - 10);
  await send(a, linked, "before", t - 1);
  const first = await send(a, linked, "linked", t);
  const second = await send(b, await entry(b, "mine@y.io", null, t), "unlinked", t + 1);
  await send(c, await entry(c, "mine@y.io", other, t), "someone else's link", t + 2);
  await send(e, await entry(e, "left@y.io", me, t), "another address", t + 3);
  assert.deepEqual(await history(me), [["unlinked", second], ["linked", first]]);
  await q.run("UPDATE users SET email_verified_at = NULL WHERE id = ?", me);
  assert.deepEqual(await history(me), [], "nothing until the address is confirmed");
});

test("each account sees only its own sends and receipts, signed in or out", async () => {
  const { q, user, entry, send } = await people();
  const t = Date.now() - 1_000_000;
  const desk = await user("shared", "shared-desk@z.io", t);
  const a = await user("olda", "handed@z.io", t);
  const on = await entry(desk, "handed@z.io", a, t + 1);
  const early = await send(desk, on, "A early", t + 1);
  assert.deepEqual(await history(a), [["A early", early]]);

  // A moves to another address and sends from it.
  await q.run("UPDATE users SET email = 'moved@z.io', email_verified_at = ? WHERE id = ?", t + 100, a);
  const later = await send(desk, await entry(desk, "moved@z.io", a, t + 101), "A later", t + 101);

  // B takes the old address and sends signed out: the desk's entry is still linked to A.
  const b = await user("newb", "handed@z.io", t + 200);
  const signedOut = await send(desk, on, "B signed out", t + 201);
  assert.deepEqual(await history(a), [["A later", later]]);
  assert.deepEqual(await history(b), []);

  // B sends signed in, which links the entry to B.
  await q.run("UPDATE senders SET account_id = ? WHERE id = ?", b, on);
  const signedIn = await send(desk, on, "B signed in", t + 202);
  assert.deepEqual(await history(a), [["A later", later]]);
  assert.deepEqual(await history(b), [["B signed in", signedIn], ["B signed out", signedOut]]);
});
