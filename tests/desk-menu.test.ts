import { test } from "node:test";
import assert from "node:assert/strict";
import { testDataDir } from "./test-db";

// A throwaway local database for this test only, set before the app's modules load.
process.env.DATA_DIR = testDataDir("ft-desk-menu-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;

test("the menu shows this desk's newest callouts and projects, and nothing from another desk, for a Member of both", async () => {
  const { q } = await import("../src/lib/db");
  const { menuGroups, newByCallout, MENU_SIZE } = await import("../src/lib/desk-menu");
  const { calloutCovers } = await import("../src/lib/covers");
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

  // The menu asks for five callouts' covers, not the whole desk's.
  assert.deepEqual([...(await calloutCovers({ id: mine, actor_id: member }, MENU_SIZE)).keys()].sort((a, b) => b - a), newestFive);
  assert.equal((await calloutCovers({ id: mine, actor_id: member })).size, own.length);

  // The rows themselves are read as the person: someone on neither desk gets no projects and no covers.
  const none = await menuGroups({ id: mine, actor_id: stranger });
  assert.deepEqual(none.projects, []);
  assert.ok(none.callouts.every((c) => c.cover === null));
});
