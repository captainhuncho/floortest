import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { testDataDir } from "./test-db";

// The full player names the callout a track came in on ("Artist · Callout"). A callout's name is its desk's own: nobody
// may learn one through the player that they can't already read on their desk.
process.env.DATA_DIR = testDataDir("ft-player-callout-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;

test("a list gives the player only its own desk's callout names, and the app's API gets none", async () => {
  const { q } = await import("../src/lib/db");
  const { loadRows } = await import("../src/app/dashboard/rows");
  const { toPlayer, musicToPlayer } = await import("../src/lib/player-track");
  const t = Date.now();
  let n = 0;
  const desk = async (handle: string, callout: string) => {
    const id = (await q.get<{ id: number }>(
      "INSERT INTO users (email, password_hash, name, handle, plan, tz, created_at, email_verified_at) VALUES (?, 'h', ?, ?, 'team', 'UTC', ?, ?) RETURNING id",
      `${handle}@x.io`, handle, handle, t, t,
    ))!.id;
    const sender = (await q.get<{ id: number }>("INSERT INTO senders (user_id, email, name, created_at) VALUES (?, 's@x.io', 'S', ?) RETURNING id", id, t))!.id;
    const coll = (await q.get<{ id: number }>("INSERT INTO collections (user_id, name, created_at) VALUES (?, ?, ?) RETURNING id", id, callout, t))!.id;
    const track = async (collection: number | null) =>
      (await q.get<{ id: number }>(
        "INSERT INTO tracks (user_id, sender_id, collection_id, title, artist, token, file_key, original_name, mime, size, created_at) VALUES (?,?,?,'T','A',?,?,'a.wav','audio/wav',1,?) RETURNING id",
        id, sender, collection, `pcall${++n}`, `audio/pcall${n}.wav`, t + n,
      ))!.id;
    return { id, coll, inCallout: await track(coll), loose: await track(null), track };
  };
  const a = await desk("calla", "Alpha basement");
  const b = await desk("callb", "Bravo rooftop");

  const rows = await loadRows(a.id, { covers: true, actor: a.id });
  const played = new Map(rows.map((r) => [r.id, toPlayer(r)]));
  assert.equal(played.get(a.inCallout)?.callout, "Alpha basement", "its own callout, by name");
  assert.ok(!("callout" in played.get(a.loose)!), "a track in no callout names none");
  assert.equal(played.get(a.inCallout)?.from, undefined, "the name alone doesn't change what the top line says");
  assert.ok(!JSON.stringify(rows).includes("Bravo rooftop"), "another desk's callout name is nowhere in the list");

  // Asked for as someone who isn't on that desk, the list is empty; and a track can't be filed under another desk's callout.
  assert.deepEqual(await loadRows(b.id, { covers: true, actor: a.id }), []);
  await assert.rejects(a.track(b.coll), /tracks_collection_same_desk/);

  assert.ok((await loadRows(a.id, { actor: a.id })).every((r) => !("callout" in r)), "nothing extra in the app's payload");
  assert.ok(!("callout" in musicToPlayer({ id: 1, title: "T", artist: "A", peaks: null, duration: 60 })), "a Projects track came in on no callout");
});

test("every list that names a callout for the player reads it on the track's own desk", () => {
  for (const file of ["src/app/dashboard/rows.ts", "src/app/dashboard/list/SubmissionsList.tsx", "src/app/dashboard/review/page.tsx", "src/lib/contact.ts"]) {
    const joins = fs.readFileSync(file, "utf8").match(/JOIN collections c ON [^`]*?(?= LEFT JOIN| WHERE|\n|`|")/g) ?? [];
    assert.ok(joins.length, `${file} still joins its callouts`);
    for (const j of joins) assert.match(j, /c\.id = t\.collection_id AND c\.user_id = t\.user_id/, file);
  }
});

test("the player lives on the signed-in desk only: no share, public or admin page can show it", () => {
  const files = (dir: string): string[] =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [path.join(dir, e.name)] : []));
  const all = files("src");
  const providers = all.filter((f) => /<PlayerProvider\b/.test(fs.readFileSync(f, "utf8")));
  assert.deepEqual(providers, ["src/app/dashboard/layout.tsx"], "one player, inside the desk's layout");
  const outside = all.filter((f) => !f.startsWith("src/app/dashboard/") && /\b(usePlayer|PlayerTrack|toPlayer|musicToPlayer)\b/.test(fs.readFileSync(f, "utf8")));
  assert.deepEqual(outside.toSorted(), ["src/components/Player.tsx", "src/lib/player-track.ts"], "nothing outside the desk hands it a track");
});
