import { test } from "node:test";
import assert from "node:assert/strict";
import { testDataDir } from "./test-db";
import { inRequest, type Jar } from "./request-scope";
import { agreeTerms } from "./agree-terms";

// Board #215: the photo on a person's link (owner, 29 Nov: the profile image is the cover) from the app, with the
// website's rules through one shared function (src/lib/link-image.ts). Safety's conditions: hard cap while reading,
// type from the bytes, re-encoded without metadata and with a time limit, the old file through the deletion queue,
// the key always from the database, and the website's cover upload unchanged.
process.env.DATA_DIR = testDataDir("ft-api-v1-link-image-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.RESEND_API_KEY;
delete process.env.VERCEL_ENV;

let n = 0;
async function person() {
  const { q, now } = await import("../src/lib/db");
  n++;
  const id = Number((await q.get<{ id: number }>(
    "INSERT INTO users (email, password_hash, name, first_name, last_name, handle, plan, kind, tz, created_at, email_verified_at) VALUES (?, 'h', ?, 'Ada', 'Mensah', ?, 'free', 'dj', 'UTC', ?, ?) RETURNING id",
    `li${n}@example.test`, `Link ${n}`, `liuser${n}`, now(), now(),
  ))!.id);
  await agreeTerms(id);
  const { issueAppSession } = await import("../src/lib/app-auth");
  const { accessToken } = await issueAppSession(id, "test");
  return { id, token: accessToken, handle: `liuser${n}` };
}

/** A JPEG carrying EXIF with a GPS position, as a phone photo would. */
const phonePhoto = async () => {
  const sharp = (await import("sharp")).default;
  return new Uint8Array(
    await sharp({ create: { width: 64, height: 48, channels: 3, background: "#3366ff" } })
      .withExif({ IFD0: { Make: "TestPhone" }, IFD3: { GPSLatitudeRef: "N", GPSLatitude: "5/1 33/1 0/1" } })
      .jpeg()
      .toBuffer(),
  );
};

const form = async (bytes: Uint8Array, name = "photo.jpg", type = "image/jpeg") => {
  const f = new FormData();
  f.append("file", new File([bytes as BlobPart], name, { type }));
  const encoded = new Response(f);
  return { body: await encoded.arrayBuffer(), type: encoded.headers.get("content-type")! };
};

let ip = 0;
async function app(token: string | null, method: "POST" | "DELETE", bytes?: Uint8Array) {
  const route = await import("../src/app/api/v1/settings/link-image/route");
  const headers: Record<string, string> = token ? { authorization: `Bearer ${token}` } : {};
  let body: ArrayBuffer | undefined;
  if (bytes) {
    const f = await form(bytes);
    body = f.body;
    headers["content-type"] = f.type;
  }
  const req = new Request("http://localhost/api/v1/settings/link-image", { method, body, headers });
  const out = await inRequest(new Map(), `203.0.113.${++ip % 250}`, () => route[method](req));
  return out.answer as Response;
}

const coverOf = async (id: number) => {
  const { q } = await import("../src/lib/db");
  return (await q.get<{ cover_key: string | null }>("SELECT cover_key FROM users WHERE id = ?", id))!.cover_key;
};
/** Through the deletion queue (discardFiles): queued, deleted straight away, and the queue row cleared on success. */
const deleted = async (key: string) => {
  const { q } = await import("../src/lib/db");
  const { storage } = await import("../src/lib/storage");
  return (await (await storage()).head(key)) === null && !(await q.get("SELECT 1 FROM storage_deletions WHERE file_key = ?", key));
};

test("signed out gets 401", async () => {
  assert.equal((await app(null, "POST", await phonePhoto())).status, 401);
  assert.equal((await app(null, "DELETE")).status, 401);
});

test("an upload is stored as WebP without metadata, under a random key, and shows on the profile", async () => {
  const sharp = (await import("sharp")).default;
  const { storage } = await import("../src/lib/storage");
  const a = await person();
  const res = await app(a.token, "POST", await phonePhoto());
  assert.equal(res.status, 200);
  const { imageUrl } = await res.json();
  assert.match(imageUrl, new RegExp(`^/api/cover/${a.handle}\\?v=[\\w-]{12}$`));
  const key = (await coverOf(a.id))!;
  assert.match(key, /^covers\/[a-f0-9]{24}\.webp$/, "random key, no account id");
  assert.ok(!imageUrl.includes(key) && !imageUrl.includes("covers"), imageUrl);
  const store = await storage();
  const size = (await store.head(key))!.size;
  const meta = await sharp(Buffer.from(await store.read(key, 0, size - 1))).metadata();
  assert.equal(meta.format, "webp");
  assert.equal(meta.exif, undefined, "EXIF and GPS stripped");

  const profile = await import("../src/app/api/v1/settings/profile/route");
  const got = await (await inRequest(new Map(), "203.0.113.200", () => profile.GET(new Request("http://localhost/api/v1/settings/profile", { headers: { authorization: `Bearer ${a.token}` } })))).answer as Response;
  assert.equal((await got.json()).imageUrl, imageUrl);
});

test("replace and remove delete the old file through the deletion queue; B is untouched", async () => {
  const a = await person();
  const b = await person();
  await app(b.token, "POST", await phonePhoto());
  const bKey = await coverOf(b.id);
  await app(a.token, "POST", await phonePhoto());
  const first = (await coverOf(a.id))!;
  await app(a.token, "POST", await phonePhoto());
  const second = (await coverOf(a.id))!;
  assert.notEqual(first, second);
  assert.ok(await deleted(first), "the replaced file is gone");
  const del = await app(a.token, "DELETE");
  assert.deepEqual(await del.json(), { imageUrl: null });
  assert.equal(await coverOf(a.id), null);
  assert.ok(await deleted(second), "the removed file is gone");
  assert.equal(await coverOf(b.id), bKey, "B's photo is untouched");
});

test("type comes from the bytes; too big is refused while reading", async () => {
  const a = await person();
  const text = new TextEncoder().encode("<svg onload=alert(1)></svg>".padEnd(2000, " "));
  const wrong = await app(a.token, "POST", text);
  assert.equal(wrong.status, 415);
  const big = new Uint8Array(4_100_000);
  big.set([0xff, 0xd8, 0xff]);
  const refused = await app(a.token, "POST", big);
  assert.equal(refused.status, 413);
  assert.equal((await refused.json()).error, "Images must be under 4 MB.", "the cap is 4 MB (board #425)");
  assert.equal(await coverOf(a.id), null, "nothing stored");
});

test("20 changes a day, then 429", async () => {
  const a = await person();
  const codes: number[] = [];
  for (let i = 0; i < 21; i++) codes.push((await app(a.token, "DELETE")).status);
  assert.deepEqual([codes[19], codes[20]], [200, 429]);
});

test("the website's cover upload keeps its answers, guard and storage", async () => {
  const { createSession } = await import("../src/lib/auth");
  const route = await import("../src/app/api/cover/route");
  const a = await person();
  const jar: Jar = new Map();
  await inRequest(jar, "10.9.0.3", () => createSession(a.id));
  const call = async (method: "POST" | "DELETE", bytes?: Uint8Array) => {
    let init: RequestInit = { method };
    if (bytes) {
      const f = await form(bytes);
      init = { method, body: f.body, headers: { "content-type": f.type } };
    }
    const out = await inRequest(jar, "10.9.0.3", () => (method === "POST" ? route.POST(new Request("http://localhost/api/cover", init)) : route.DELETE()), { dropAfter: true });
    const res = out.answer as Response;
    return { status: res.status, body: await res.json() };
  };
  assert.deepEqual(await call("POST", await phonePhoto()), { status: 200, body: { ok: true } });
  assert.match((await coverOf(a.id))!, /^covers\/[a-f0-9]{24}\.webp$/);
  assert.deepEqual(await call("POST", new TextEncoder().encode("not an image at all")), { status: 415, body: { error: "Use a JPG, PNG or WebP image." } });
  assert.deepEqual(await call("DELETE"), { status: 200, body: { ok: true } });
  assert.equal(await coverOf(a.id), null);
});

// PGlite runs one connection, so this checks the outcome, not the lock; on Postgres the single swapCoverKey statement (row lock, READ COMMITTED re-check) guarantees it.
test("two uploads at once leave one photo and no orphaned file", async () => {
  const { q } = await import("../src/lib/db");
  const { storage } = await import("../src/lib/storage");
  const a = await person();
  await app(a.token, "POST", await phonePhoto());
  const first = (await coverOf(a.id))!;
  const seen = new Set((await q.all<{ file_key: string }>("SELECT file_key FROM file_digests")).map((r) => r.file_key));
  const [r1, r2] = await Promise.all([app(a.token, "POST", await phonePhoto()), app(a.token, "POST", await phonePhoto())]);
  assert.deepEqual([r1.status, r2.status], [200, 200]);
  const kept = (await coverOf(a.id))!;
  const fresh = (await q.all<{ file_key: string }>("SELECT file_key FROM file_digests")).map((r) => r.file_key).filter((k) => !seen.has(k));
  assert.equal(fresh.length, 2, "both uploads wrote a file");
  assert.ok(fresh.includes(kept), "one of them is the saved photo");
  const store = await storage();
  assert.ok(await store.head(kept), "the saved photo is there");
  for (const k of [first, ...fresh.filter((k) => k !== kept)]) assert.equal(await store.head(k), null, `${k} was replaced and is gone`);
});

test("the profile picture keeps up to 4000px, and ?size=original streams the stored bytes (board #425)", async () => {
  const sharp = (await import("sharp")).default;
  const { storage } = await import("../src/lib/storage");
  const a = await person();
  const wide = new Uint8Array(await sharp({ create: { width: 3200, height: 40, channels: 3, background: "#3366ff" } }).jpeg().toBuffer());
  assert.equal((await app(a.token, "POST", wide)).status, 200);
  const key = (await coverOf(a.id))!;
  const store = await storage();
  const kept = await store.read(key, 0, (await store.head(key))!.size - 1);
  assert.equal((await sharp(kept).metadata()).width, 3200, "not shrunk to 1600px any more");
  const cover = await import("../src/app/api/cover/[handle]/route");
  const res = await (await inRequest(new Map(), "203.0.113.201", () =>
    cover.GET(new Request(`http://localhost/api/cover/${a.handle}?size=original`), { params: Promise.resolve({ handle: a.handle }) } as never))).answer as Response;
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("location"), null, "no redirect");
  assert.equal(res.headers.get("content-type"), "image/webp");
  assert.equal(res.headers.get("cache-control"), "public, max-age=3600", "an hour, so a hold or takedown reaches cached viewers");
  assert.deepEqual(new Uint8Array(await res.arrayBuffer()), new Uint8Array(kept));
  const stale = await (await inRequest(new Map(), "203.0.113.202", () =>
    cover.GET(new Request(`http://localhost/api/cover/${a.handle}?size=original&v=old`), { params: Promise.resolve({ handle: a.handle }) } as never))).answer as Response;
  assert.equal(stale.headers.get("cache-control"), "public, max-age=3600", "a stale or missing v gets no longer cache");
  // Without a signed-link store (as here) the plain path streams too: the same hour.
  const plain = await (await inRequest(new Map(), "203.0.113.203", () =>
    cover.GET(new Request(`http://localhost/api/cover/${a.handle}`), { params: Promise.resolve({ handle: a.handle }) } as never))).answer as Response;
  if (plain.status === 200) assert.equal(plain.headers.get("cache-control"), "public, max-age=3600", "the stream fallback has the same takedown window");
  else assert.match(plain.headers.get("cache-control") ?? "", /max-age=3600/, "the redirect keeps its hour");
});
