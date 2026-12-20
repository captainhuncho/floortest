import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { tidyLines, type MenuEntry } from "../src/app/dashboard/ActionMenu";
import { canMoveFolder, folderChoice } from "../src/app/dashboard/collections/add-items";
import { coverScale } from "../src/app/dashboard/collections/ShrinkingCover";

const item = (label: string): MenuEntry => ({ label, icon: "x", run: () => {} });
const shape = (list: MenuEntry[]) => tidyLines(list).map((e) => (e === "-" ? "-" : "label" in e ? e.label : e.words));

test("lines only stand between two groups, whatever a person may not see", () => {
  assert.deepEqual(shape(["-", item("a"), "-", "-", item("b"), "-"]), ["a", "-", "b"]);
  assert.deepEqual(shape(["-", "-", item("a")]), ["a"]);
  assert.deepEqual(shape(["-", "-"]), []);
});

test("the cover loses 9px for every 10px scrolled, stops at 40 percent and never grows", () => {
  assert.equal(coverScale(0, 288), 1);
  assert.equal(coverScale(-60, 288), 1, "a pull to refresh leaves it at full size");
  assert.ok(Math.abs(coverScale(100, 288) * 288 - 198) < 0.001);
  assert.equal(coverScale(5000, 288), 0.4);
});

test("Move to folder shows only when there is somewhere else to go, with the folder's own cover first", () => {
  const f = folderChoice({ id: 3, name: "Club", count: 2, art: null, preview: [{ art: null }, { art: "/b" }] });
  assert.deepEqual(f, { id: 3, name: "Club", count: 2, cover: "/b" });
  assert.equal(folderChoice({ id: 3, name: "Club", count: 2, art: "/own", preview: [{ art: "/b" }] }).cover, "/own");
  assert.equal(canMoveFolder([], null), false);
  assert.equal(canMoveFolder([f], null), true);
  assert.equal(canMoveFolder([f], 3), true, "out of the folder it's in");
  assert.equal(canMoveFolder(undefined, null), false);
});

test("Delete comes last and in red in every menu that has it", () => {
  for (const file of ["review/trackItems.ts", "review/MoreMenu.tsx", "projects/MusicList.tsx", "projects/ProjectsUI.tsx", "collections/Folders.tsx"]) {
    const items = readFileSync(`src/app/dashboard/${file}`, "utf8").split("\n").filter((l) => /\blabel: /.test(l) && /\bicon: /.test(l));
    const at = items.findIndex((l) => /label: "Delete/.test(l));
    assert.ok(at >= 0 && at === items.length - 1, `${file}: Delete is last`);
    assert.match(items[at], /danger: true/, `${file}: Delete is red`);
  }
});
