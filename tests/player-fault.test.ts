import assert from "node:assert/strict";
import { test } from "node:test";
import { whyNotPlaying } from "../src/lib/player-fault";

const answers = (status: number) => (async () => new Response(null, { status })) as unknown as typeof fetch;

test("a refusal from the app means the track is gone", async () => {
  for (const status of [401, 403, 404, 410]) assert.equal(await whyNotPlaying("/api/tracks/1/audio", answers(status)), "gone", String(status));
});

test("a server fault, too many tries, a link that is given and no answer at all count as the connection", async () => {
  for (const status of [200, 206, 302, 429, 500, 503]) assert.equal(await whyNotPlaying("/api/tracks/1/audio", answers(status)), "connection", String(status));
  const down = (async () => {
    throw new TypeError("Failed to fetch");
  }) as unknown as typeof fetch;
  assert.equal(await whyNotPlaying("/api/tracks/1/audio", down), "connection");
});

test("it asks the track's own address, for one byte, and never follows the link it is given", async () => {
  let asked: { url: string; init?: RequestInit } | undefined;
  const ask = (async (url: string, init?: RequestInit) => {
    asked = { url, init };
    return new Response(null, { status: 404 });
  }) as unknown as typeof fetch;
  await whyNotPlaying("/api/music/7/audio", ask);
  assert.equal(asked?.url, "/api/music/7/audio");
  assert.equal(asked?.init?.redirect, "manual");
  assert.equal(new Headers(asked?.init?.headers).get("range"), "bytes=0-0");
  assert.ok(asked?.init?.signal, "it gives up after a while");
});
