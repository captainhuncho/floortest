import { test } from "node:test";
import assert from "node:assert/strict";
import { morePlacesFor, placesFor } from "../src/app/dashboard/places";
import { deskInitials } from "../src/app/dashboard/DeskLook";
import { deskMenuPath, setDeskMenu, subscribeDeskMenu } from "../src/app/dashboard/deskMenuStore";
import { deskKeyTarget } from "../src/app/dashboard/deskKeys";

const key = (k: string, more: Partial<KeyboardEvent> = {}) => ({ key: k, metaKey: true, ctrlKey: false, altKey: false, shiftKey: false, ...more });

test("the menu lists five places, and Send only for someone who may send", () => {
  assert.deepEqual(placesFor(true).map((p) => p.label), ["Floor", "Collections", "Queue", "Prepare", "Send"]);
  assert.deepEqual(placesFor(false).map((p) => p.label), ["Floor", "Collections", "Queue", "Prepare"]);
});

test("More keeps the same order on phones and in the sidebar, with Analytics only for permitted roles", () => {
  assert.deepEqual(morePlacesFor(true).map((p) => p.label), ["Contacts", "Activity", "Analytics", "How it works"]);
  assert.deepEqual(morePlacesFor(false).map((p) => p.label), ["Contacts", "Activity", "How it works"]);
});

test("a page under a place marks that place, and a look-alike path does not", () => {
  const here = (path: string) => placesFor(true).filter((p) => p.here(path)).map((p) => p.label);
  assert.deepEqual(here("/dashboard/projects/4"), ["Collections"]);
  assert.deepEqual(here("/dashboard/collections"), ["Collections"]);
  assert.deepEqual(here("/dashboard/settings"), []);
  assert.deepEqual(here("/dashboard/sendings"), []);
});

test("desk keys: menu pages, Search and Settings, and nothing without the modifier", () => {
  assert.equal(deskKeyTarget(key("1"), true), "/dashboard/floor");
  assert.equal(deskKeyTarget(key("5"), true), "/dashboard/send");
  assert.equal(deskKeyTarget(key("5"), false), null);
  assert.equal(deskKeyTarget(key("k"), true), "/dashboard/search");
  assert.equal(deskKeyTarget(key("F"), true), "/dashboard/search");
  assert.equal(deskKeyTarget(key(","), true), "/dashboard/settings");
  assert.equal(deskKeyTarget(key("k", { metaKey: false }), true), null);
  assert.equal(deskKeyTarget(key("k", { shiftKey: true }), true), null);
});

test("the cover letters for a callout with no picture", () => {
  assert.equal(deskInitials("Harmattan Callout"), "HC");
  assert.equal(deskInitials("  "), "?");
});

test("the tablet menu tells its listeners once per change", () => {
  let calls = 0;
  const stop = subscribeDeskMenu(() => calls++);
  setDeskMenu("/dashboard/floor");
  setDeskMenu("/dashboard/floor");
  assert.equal(deskMenuPath(), "/dashboard/floor");
  setDeskMenu(null);
  stop();
  assert.equal(calls, 2);
});
