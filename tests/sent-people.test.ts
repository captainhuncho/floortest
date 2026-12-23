import assert from "node:assert/strict";
import test from "node:test";
import { personalHistory, recipients } from "../src/lib/sent-people";

test("only verified senders on their own desk can browse personal recipients", () => {
  const owner = { id: 1, actor_id: 1, role: "owner" as const, email_verified_at: 100 };
  assert.ok(personalHistory(owner, false));
  assert.ok(!personalHistory(owner, true));
  assert.ok(!personalHistory({ ...owner, email_verified_at: null }, false));
  assert.ok(!personalHistory({ ...owner, actor_id: 2 }, false));
  for (const role of ["member", "admin"] as const)
    assert.ok(!personalHistory({ ...owner, role }, false));
});

test("same-name recipients stay distinct and a repeat send moves a person first", () => {
  const people = recipients(["alex", "zara", "other", "zara"].map((handle, id) =>
    ({ id, created_at: Math.min(id, 2), receiver: handle === "zara" ? "Zara" : "Alex", handle })));
  assert.deepEqual([...people.keys()], ["zara", "other", "alex"]);
  assert.deepEqual(people.get("zara")?.tracks.map((t) => t.id), [3, 1]);
});
