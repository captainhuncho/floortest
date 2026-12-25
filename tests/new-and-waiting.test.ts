import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { agreeTerms } from "./agree-terms";
import { stubBrowserParts } from "./browser-parts";
import { inRequest } from "./request-scope";
import { testDataDir } from "./test-db";

// One rule on every screen (owner, 23 Dec): waiting = no Keep or Not for me yet; new = waiting and not played yet.
process.env.DATA_DIR = testDataDir("ft-new-waiting-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.VERCEL_ENV;

stubBrowserParts();

const IP = "203.0.113.98";
const source = (file: string) => readFileSync(new URL(`../src/app/dashboard/${file}`, import.meta.url), "utf8");

test("a callout with one played and one unplayed waiting track says 1 new and 2 waiting", async () => {
  const { q } = await import("../src/lib/db");
  const T = Date.now() - 1_000_000;
  const id = Number((await q.get<{ id: number }>(
    "INSERT INTO users (email, password_hash, name, handle, plan, kind, tz, created_at, email_verified_at) VALUES ('nora@example.test', 'h', 'Nora', 'newwaitnora', 'free', 'dj', 'UTC', ?, ?) RETURNING id", T, T,
  ))!.id);
  await agreeTerms(id);
  const jar = new Map<string, string>();
  const { createSession } = await import("../src/lib/auth");
  await inRequest(jar, IP, () => createSession(id));

  const callout = Number((await q.get<{ id: number }>("INSERT INTO collections (user_id, name, created_at) VALUES (?, 'Warm up', ?) RETURNING id", id, T))!.id);
  const sender = Number((await q.get<{ id: number }>("INSERT INTO senders (user_id, email, name, created_at) VALUES (?, 's@example.test', 'S', ?) RETURNING id", id, T))!.id);
  const states = [[null, null], [null, T], ["kept", T]] as const;
  for (const [i, [decision, played]] of states.entries())
    await q.run(
      "INSERT INTO tracks (user_id, sender_id, collection_id, token, title, artist, original_name, mime, size, created_at, decision, decided_at, played_at) VALUES (?, ?, ?, ?, 'T', 'A', 't.wav', 'audio/wav', 1, ?, ?, ?, ?)",
      id, sender, callout, `newwait-${i}`, T + i, decision, decision && T, played,
    );

  const { default: Collections } = await import("../src/app/dashboard/collections/page");
  const { default: Callout } = await import("../src/app/dashboard/collections/[id]/page");
  const list = await inRequest(jar, IP, () => Collections({ searchParams: Promise.resolve({}) }), { dropAfter: true });
  const tile = JSON.stringify(list.answer);
  assert.ok(tile.includes('"needsReview":2'), "the line under it and its menu count both waiting tracks");
  assert.ok(tile.includes('"fresh":1'), "the mark counts only the one not played yet");

  const page = await inRequest(jar, IP, () => Callout({ params: Promise.resolve({ id: String(callout) }), searchParams: Promise.resolve({}) } as never), { dropAfter: true });
  assert.ok(JSON.stringify(page.answer).includes('"Review ",2," waiting"'), "its button takes both to the Queue");
});

test("the mark says new; the menu and the Queue's callout picker say waiting", () => {
  const tile = source("collections/CollectionForms.tsx");
  assert.ok(tile.includes("{fresh > 0 && ") && tile.includes("{fresh} new</span>"), "no mark at 0");
  assert.ok(tile.includes("label: `Review ${c.needsReview} waiting`"));
  assert.ok(source("review/page.tsx").includes("`${c.name} · ${c.needs_review} waiting`"));
});

test("a desk with one person isn't told its notes are for a team", () => {
  const notes = source("NotesSheet.tsx");
  assert.ok(notes.includes('list?.solo ? "Write a note" : "Write a note for the team"'));
  assert.ok(notes.includes('list.solo ? "No notes yet." : "No notes yet. Notes here are for your team only."'));
  assert.equal(notes.match(/\{write\}/g)?.length, 2, "the field's label and its placeholder");
});
