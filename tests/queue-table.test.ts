import { test } from "node:test";
import assert from "node:assert/strict";
import { downloadedCount, downloadedWords, keepsWords, laterLast, nextSort, sortRows, type QueueCan, type QueueRow } from "../src/app/dashboard/review/queueRow";
import { narrowedBy, queueHref, queueParams } from "../src/app/dashboard/review/queueAddress";
import { trackItems } from "../src/app/dashboard/review/trackItems";

const row = (id: number, over: Partial<QueueRow> = {}): QueueRow => ({
  id, title: `Track ${id}`, artist: "A", sender: "Sam", senderId: 1, senderEmail: "s@send.io", senderVerified: true, meta: [], mixLabel: null,
  duplicateOf: null, message: "", duration: 200, peaks: null, decision: null, played: false, downloaded: false, canReply: true,
  createdAt: 0, genre: "House", bpm: 120, key: null, callout: { id: 1, name: "One" }, folder: null, okToPlay: true, daysLeft: 12, mine: false,
  playedOut: false, shortlisted: false, energy: null, cues: [], history: [], ...over,
});
const ids = (rows: QueueRow[]) => rows.map((r) => r.id);
const all: QueueCan = { manage: true, playOut: true, team: true, stems: true, windows: true };
const labels = (r: QueueRow, can = all, callouts = 2) => trackItems(r, can, callouts).filter((i) => i !== "-").map((i) => (typeof i === "string" ? i : i.label));

test("a column sorts up, then down, then back to the list's own order", () => {
  const up = nextSort(null, "bpm");
  assert.deepEqual(up, { key: "bpm", down: false });
  assert.deepEqual(nextSort(up, "bpm"), { key: "bpm", down: true });
  assert.equal(nextSort({ key: "bpm", down: true }, "bpm"), null);
  assert.deepEqual(nextSort({ key: "bpm", down: true }, "title"), { key: "title", down: false }, "another column starts going up");
});

test("sorting keeps ties in order and puts tracks without the detail last, both ways", () => {
  const rows = [row(1, { bpm: 128 }), row(2, { bpm: null }), row(3, { bpm: 122 }), row(4, { bpm: 128 })];
  assert.deepEqual(ids(sortRows(rows, { key: "bpm", down: false })), [3, 1, 4, 2]);
  assert.deepEqual(ids(sortRows(rows, { key: "bpm", down: true })), [1, 4, 3, 2]);
  assert.deepEqual(ids(sortRows(rows, null)), [1, 2, 3, 4]);
  assert.deepEqual(ids(sortRows([row(1, { title: "beta" }), row(2, { title: "Alpha" })], { key: "title", down: false })), [2, 1], "capitals don't matter");
});

test("Later moves a track to the end, in the order they were put off", () => {
  assert.deepEqual(ids(laterLast([row(1), row(2), row(3)], [2, 1])), [3, 2, 1]);
  assert.deepEqual(ids(laterLast([row(1), row(2)], [9])), [1, 2], "a track that has left the list is ignored");
});

test("the address keeps the search, tab and filters, and drops the open track and the layout", () => {
  const now = queueParams(new URLSearchParams("view=queue&full=1&t=5&s=kept&q=a%20b&genre=House&x=1"));
  assert.deepEqual(now, { s: "kept", q: "a b", genre: "House" });
  assert.equal(queueHref(now, { genre: "", bpm: "140+" }), "/dashboard/review?view=list&s=kept&q=a+b&bpm=140%2B");
  assert.equal(narrowedBy(now), 1, "the tab and the search aren't filters");
});

test("the menu offers each person only what they may do", () => {
  const waiting = labels(row(1, { folder: { id: "f", title: "Dust EP" } }));
  assert.deepEqual(waiting, [
    "Keep", "Not for me", "Later", "Keep all undecided in Dust EP", "Not for me: all undecided", "Add a note", "Team note", "Shortlist", "Comment for the team", "Reply to Sam",
    "Stems", "Download", "Copy link", "Move to callout", "Details", "Report", "Delete",
  ]);
  const member = labels(row(1, { decision: "kept" }), { manage: false, playOut: false, team: true, stems: true, windows: true });
  assert.ok(!member.includes("Delete") && !member.includes("Played it out"), "a member neither deletes nor marks played out");
  assert.ok(member.includes("Back to Needs review") && !member.includes("Later"));
  assert.ok(member.includes("Not for me") && !member.includes("Keep"), "the answer it already has is left out");
  assert.deepEqual(labels(row(1, { decision: "passed" })).slice(0, 2), ["Keep", "Back to Needs review"]);
  assert.ok(!labels(row(1), { ...all, team: false }).includes("Team note"), "a desk of one has no team notes");
  assert.ok(!labels(row(1), all, 1).includes("Move to callout"), "nowhere else to move it");
  const staff = labels(row(1), { ...all, windows: false });
  assert.ok(!staff.includes("Comment for the team") && !staff.includes("Stems"), "staff viewing a desk get no window that would be refused");
  assert.ok(staff.includes("Details"), "the rest of the menu stays");
});

test("evaluation-only tracks are asked about, never marked played out; a Projects copy has no one to write to", () => {
  const ask = labels(row(1, { decision: "kept", okToPlay: false }));
  assert.ok(ask.includes("Evaluation only: ask before playing it out") && !ask.includes("Played it out"));
  const copy = labels(row(1, { decision: "kept", canReply: false }));
  for (const gone of ["Add a note", "Reply to Sam", "Played it out", "Stems"]) assert.ok(!copy.includes(gone), gone);
});

test("when a file goes is said in the desk's words", () => {
  assert.equal(keepsWords(null, 1), "Deletes in 1 day unless you keep it");
  assert.equal(keepsWords("passed", 24), "Deletes in 24 days");
  assert.equal(keepsWords("kept", null), "Kept until you delete it");
});

test("a download says who is told; a Projects copy has no sender to tell", () => {
  assert.equal(downloadedWords(row(1)), "Downloading Track 1. The sender is told when it finishes.");
  assert.equal(downloadedWords(row(1, { canReply: false })), "Downloading Track 1.");
  assert.equal(downloadedCount(1, 0), "Downloading 1 track. The sender is told when it finishes.");
  assert.equal(downloadedCount(3, 0), "Downloading 3 tracks. The senders are told as each one finishes.");
  assert.equal(downloadedCount(1, 1), "Downloading 1 track.");
  assert.equal(downloadedCount(3, 3), "Downloading 3 tracks.");
  assert.equal(downloadedCount(3, 1), "Downloading 3 tracks. The senders are told as each one finishes.", "the owner's line for a mix");
});
