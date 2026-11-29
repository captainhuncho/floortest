import { test } from "node:test";
import assert from "node:assert/strict";
import { testDataDir } from "./test-db";

process.env.DATA_DIR = testDataDir("ft-ratelimit-ip-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;

/** Runs `fn` with VERCEL set (as on the live site and previews) or unset (local), then puts it back. */
async function onVercel<T>(on: boolean, fn: () => T | Promise<T>) {
  const before = process.env.VERCEL;
  if (on) process.env.VERCEL = "1";
  else delete process.env.VERCEL;
  try {
    return await fn();
  } finally {
    if (before === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = before;
  }
}

const spoofed = { "cf-connecting-ip": "1.1.1.1", "x-real-ip": "2.2.2.2", "x-forwarded-for": "3.3.3.3, 4.4.4.4" };

test("on Vercel only Vercel's own header names the visitor: a client can't pick its rate-limit key", async () => {
  const { ipFrom } = await import("../src/lib/ratelimit");
  await onVercel(true, () => {
    assert.equal(ipFrom(new Headers({ ...spoofed, "x-vercel-forwarded-for": "9.9.9.9, 8.8.8.8" })), "9.9.9.9");
    // Without Vercel's header every caller shares one key, rather than each choosing its own.
    assert.equal(ipFrom(new Headers(spoofed)), "unknown");
  });
});

test("off Vercel (local dev) the usual headers still work, in order", async () => {
  const { ipFrom } = await import("../src/lib/ratelimit");
  await onVercel(false, () => {
    assert.equal(ipFrom(new Headers(spoofed)), "1.1.1.1");
    assert.equal(ipFrom(new Headers({ "x-forwarded-for": " 3.3.3.3 , 4.4.4.4" })), "3.3.3.3");
    assert.equal(ipFrom(new Headers()), "local");
  });
});
