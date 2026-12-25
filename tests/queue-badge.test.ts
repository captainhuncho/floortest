import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stubBrowserParts } from "./browser-parts";
import { inRequest } from "./request-scope";
import { testDataDir } from "./test-db";

// The number on Queue in the menu is the Queue's own Needs review count.
process.env.DATA_DIR = testDataDir("ft-queue-badge-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;

stubBrowserParts();

test("the number on Queue counts every waiting track, a track with no callout included, as the Queue does", async () => {
  const { q } = await import("../src/lib/db");
  const { waitingCount } = await import("../src/lib/desk");
  const { SubmissionsList } = await import("../src/app/dashboard/list/SubmissionsList");
  const T = Date.now();
  const user = async (name: string) =>
    Number((await q.get<{ id: number }>(
      "INSERT INTO users (email, password_hash, name, handle, plan, tz, created_at, email_verified_at) VALUES (?, 'h', ?, ?, 'team', 'UTC', ?, ?) RETURNING id",
      `${name}@example.test`, name, `queuebadge${name}`, T, T,
    ))!.id);
  const [desk, other, admin, member, stranger] = [await user("olive"), await user("kofi"), await user("yaa"), await user("mina"), await user("sam")];
  for (const [who, role] of [[admin, "admin"], [member, "member"]] as const)
    await q.run("INSERT INTO account_members (account_id, user_id, role, created_at) VALUES (?, ?, ?, ?)", desk, who, role, T);

  let n = 0;
  const callout = async (owner: number) =>
    Number((await q.get<{ id: number }>("INSERT INTO collections (user_id, name, created_at) VALUES (?, 'Warm up', ?) RETURNING id", owner, T))!.id);
  const track = async (owner: number, collection: number | null, state: { decision?: string; deleted?: boolean; played?: boolean } = {}) => {
    const sender = Number((await q.get<{ id: number }>("INSERT INTO senders (user_id, email, name, created_at) VALUES (?, ?, 'S', ?) RETURNING id", owner, `s${++n}@example.test`, T))!.id);
    await q.run(
      "INSERT INTO tracks (user_id, sender_id, collection_id, token, title, artist, original_name, mime, size, created_at, decision, decided_at, deleted_at, played_at) VALUES (?, ?, ?, ?, 'T', 'A', 't.wav', 'audio/wav', 1, ?, ?, ?, ?, ?)",
      owner, sender, collection, `badge-${n}`, T, state.decision ?? null, state.decision ? T : null, state.deleted ? T : null, state.played ? T : null,
    );
  };
  const mine = await callout(desk);
  await track(desk, mine);
  await track(desk, mine, { played: true });
  await track(desk, null); // sent to the link with no callout
  // None of these wait here: answered, deleted, or on another desk.
  await track(desk, mine, { decision: "kept" });
  await track(desk, null, { decision: "passed" });
  await track(desk, null, { deleted: true });
  await track(other, await callout(other));
  await track(other, null);

  /** The Needs review tab's number, as the Queue page hands it to the browser. */
  const queueSays = async (actor: number, role: string) => {
    const seen = { id: desk, actor_id: actor, role, plan: "team", tz: "UTC", handle: "queuebadgeolive" } as never;
    const { answer } = await inRequest(new Map(), "203.0.113.97", () => SubmissionsList({ user: seen, sp: {} as never }), { dropAfter: true });
    const tab = JSON.stringify(answer).match(/"key":"review","label":"Needs review","count":(\d+)/);
    assert.ok(tab, "the Queue has its Needs review tab");
    return Number(tab[1]);
  };

  // The owner, an A&R / Admin and a member see the same number in the menu as in the Queue.
  for (const [actor, role] of [[desk, "owner"], [admin, "admin"], [member, "member"]] as const) {
    assert.equal(await waitingCount({ id: desk, actor_id: actor }), 3, role);
    assert.equal(await queueSays(actor, role), 3, `${role}: the Queue`);
  }
  // Read as the person: someone who isn't on the desk counts nothing.
  assert.equal(await waitingCount({ id: desk, actor_id: stranger }), 0);
  assert.equal(await waitingCount({ id: other, actor_id: admin }), 0);
  assert.equal(await waitingCount({ id: other, actor_id: member }), 0);
});

test("the menu and the phone tabs both show that number", () => {
  const layout = readFileSync(new URL("../src/app/dashboard/layout.tsx", import.meta.url), "utf8");
  assert.match(layout, /const \[needsReview, [^\]]+\] = await Promise\.all\(\[\n    waitingCount\(user\),/);
  assert.equal(layout.match(/needsReview=\{needsReview\}/g)?.length, 2);
});
