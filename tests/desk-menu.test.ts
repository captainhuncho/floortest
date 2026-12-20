import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Queryable } from "../src/lib/db";
import { testDataDir } from "./test-db";

// A throwaway local database for this test only, set before the app's modules load.
process.env.DATA_DIR = testDataDir("ft-desk-menu-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;

test("the menu shows this desk's newest callouts and projects, and nothing from another desk, for a Member of both", async () => {
  const { q } = await import("../src/lib/db");
  const { getDb } = await import("../src/lib/db/client");
  const { menuGroups, newByCallout, MENU_SIZE } = await import("../src/lib/desk-menu");
  const t = Date.now();
  const user = async (handle: string) =>
    (await q.get<{ id: number }>(
      "INSERT INTO users (email, password_hash, name, handle, plan, tz, created_at, email_verified_at) VALUES (?, 'h', ?, ?, 'team', 'UTC', ?, ?) RETURNING id",
      `${handle}@x.io`, handle, handle, t, t,
    ))!.id;
  const [mine, theirs, member, stranger] = [await user("menumine"), await user("menutheirs"), await user("menumember"), await user("menustranger")];
  for (const desk of [mine, theirs]) await q.run("INSERT INTO account_members (account_id, user_id, role, created_at) VALUES (?, ?, 'member', ?)", desk, member, t);

  let n = 0;
  const fill = async (desk: number, word: string, size: number) => {
    const sender = (await q.get<{ id: number }>("INSERT INTO senders (user_id, email, name, created_at) VALUES (?, 's@x.io', 'S', ?) RETURNING id", desk, t))!.id;
    const ids: number[] = [];
    for (let i = 0; i < size; i++) {
      const id = (await q.get<{ id: number }>("INSERT INTO collections (user_id, name, created_at) VALUES (?, ?, ?) RETURNING id", desk, `${word} callout ${i}`, t + i))!.id;
      ids.push(Number(id));
      for (const [decision, played] of [[null, null], [null, t], ["kept", null]] as const)
        await q.run(
          "INSERT INTO tracks (user_id, sender_id, collection_id, title, artist, token, file_key, original_name, mime, size, art_key, created_at, decision, played_at) VALUES (?,?,?,'T','A',?,'k','a.wav','audio/wav',1,?,?,?,?)",
          desk, sender, id, `menu${++n}`, `track-art/${word}${n}.jpg`, t + n, decision, played,
        );
    }
    await q.run("INSERT INTO library_folders (user_id, name, created_at) VALUES (?, ?, ?)", desk, `${word} project`, t);
    return ids;
  };
  const own = await fill(mine, "Mine", MENU_SIZE + 2);
  const other = await fill(theirs, "Theirs", 2);
  const newestFive = own.slice(-MENU_SIZE).reverse();

  for (const actor_id of [mine, member]) {
    const menu = await menuGroups({ id: mine, actor_id });
    assert.deepEqual(menu.callouts.map((c) => c.id), newestFive);
    assert.ok(menu.callouts.every((c) => c.fresh === 1), "only tracks that are waiting and not played count as new");
    assert.ok(menu.callouts.every((c) => c.cover?.startsWith("/api/track-art/")), "each of the five has its cover");
    assert.deepEqual(menu.projects.map((p) => p.name), ["Mine project"]);
    assert.ok(!JSON.stringify(menu).includes("Theirs"));
  }
  const fresh = await newByCallout(mine);
  assert.deepEqual([...fresh.keys()].sort((a, b) => a - b), own);
  assert.ok(other.every((id) => !fresh.has(id)));

  // A callout's own artwork comes before its tracks'.
  await q.run("UPDATE collections SET art_key = 'collection-art/own.jpg' WHERE id = ?", newestFive[0]);
  assert.ok((await menuGroups({ id: mine, actor_id: member })).callouts[0].cover?.startsWith(`/api/collection-art/${newestFive[0]}?`));

  // The rows themselves are read as the person: someone on neither desk gets nothing.
  assert.deepEqual(await menuGroups({ id: mine, actor_id: stranger }), { callouts: [], projects: [] });

  // It runs on every desk page: one transaction holding one query (its other statement sets the person).
  const db = await getDb();
  const real = { tx: db.tx, all: db.all, get: db.get, run: db.run };
  const seen = { tx: 0, inside: 0, outside: 0 };
  const counted = (d: Queryable, where: "inside" | "outside"): Queryable => ({
    all: (sql, ...a) => (seen[where]++, d.all(sql, ...a)),
    get: (sql, ...a) => (seen[where]++, d.get(sql, ...a)),
    run: (sql, ...a) => (seen[where]++, d.run(sql, ...a)),
  });
  Object.assign(db, counted({ ...real }, "outside"), { tx: (fn: (t: Queryable) => Promise<unknown>) => (seen.tx++, real.tx.call(db, (t) => fn(counted(t, "inside")))) });
  try {
    assert.equal((await menuGroups({ id: mine, actor_id: member })).callouts.length, MENU_SIZE);
  } finally {
    Object.assign(db, real);
  }
  assert.deepEqual(seen, { tx: 1, inside: 2, outside: 0 });
});

test("the layout doesn't wait for the menu's groups", () => {
  const layout = readFileSync(new URL("../src/app/dashboard/layout.tsx", import.meta.url), "utf8");
  assert.match(layout, /\n  const groups = menuGroups\(user\);/);
  assert.match(layout, /groups=\{groups\}/);
});
