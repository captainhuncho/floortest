import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { test } from "node:test";

const route = readFileSync(
  new URL("../src/app/api/v1/tracks/[id]/listened/route.ts", import.meta.url),
  "utf8",
);

test("the native listened route restricts ownership lookup, not receipt generation", () => {
  assert.match(route, /await ownedTrack\(u, /, "the track lookup must keep its person-scoped RLS check");
  assert.doesNotMatch(route, /\basPerson\b/, "shared receipt copy and outbox writes must not run as ft_person");
  assert.match(route, /await recordListen\(u, t, event, token\.session\)/, "the validated track records outside person scope");
});
