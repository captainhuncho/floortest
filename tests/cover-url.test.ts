import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { testDataDir } from "./test-db";

// Board #219: a public link page never shows the cover's storage key (older keys carry the account's internal id).
// `?v=` is a short hash that only busts caches; the cover route finds the photo by link name and never reads it.
process.env.DATA_DIR = testDataDir("ft-cover-url-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.VERCEL_ENV;

test("the cover URL carries a short hash, never the key or the account id", async () => {
  const { coverUrl } = await import("../src/lib/cover-url");
  const url = coverUrl("realdj", "covers/4242-abc123.webp")!;
  assert.match(url, /^\/api\/cover\/realdj\?v=[\w-]{12}$/);
  assert.ok(!url.includes("4242") && !url.includes("covers"), url);
  assert.notEqual(url, coverUrl("realdj", "covers/4242-def456.webp"), "a new photo busts the cache");
  assert.equal(coverUrl("realdj", null), null);
});

test("a new cover key is random only", async () => {
  const { newCoverKey } = await import("../src/lib/cover-url");
  const a = newCoverKey();
  assert.match(a, /^covers\/[a-f0-9]{24}\.webp$/);
  assert.notEqual(a, newCoverKey());
});

test("no page builds a cover URL from the raw key any more", () => {
  for (const f of ["src/app/[handle]/page.tsx", "src/app/dashboard/layout.tsx", "src/app/dashboard/settings/(index)/page.tsx", "src/app/(auth)/signup/ready/page.tsx"]) {
    const src = fs.readFileSync(f, "utf8");
    assert.doesNotMatch(src, /\/api\/cover\/\$\{/, f);
    assert.match(src, /coverUrl\(/, f);
  }
  assert.doesNotMatch(fs.readFileSync("src/app/api/cover/route.ts", "utf8"), /covers\/\$\{user\.id\}/);
});

test("the cover route serves by link name and ignores ?v= (old keys keep working)", async () => {
  const { q, now } = await import("../src/lib/db");
  const { storage } = await import("../src/lib/storage");
  const key = "covers/77-oldstyle.webp";
  await q.run("INSERT INTO users (email, password_hash, name, handle, plan, tz, cover_key, created_at) VALUES ('cv@x.io', 'h', 'Cv', 'coverdj', 'free', 'UTC', ?, ?)", key, now());
  await (await storage()).put(key, new Uint8Array([1, 2, 3]), "image/webp");
  const route = await import("../src/app/api/cover/[handle]/route");
  for (const v of ["", "?v=anything", "?v=covers%2F99-other.webp"]) {
    const res = await route.GET(new Request(`http://localhost/api/cover/coverdj${v}`, { headers: { "x-forwarded-for": `198.51.100.${v.length}` } }), { params: Promise.resolve({ handle: "coverdj" }) });
    assert.equal(res.status, 200, v);
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");
    assert.equal(res.headers.get("content-type"), "image/webp");
  }
});
