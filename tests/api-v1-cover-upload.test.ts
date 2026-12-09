import { test } from "node:test";
import assert from "node:assert/strict";
import { testDataDir } from "./test-db";
import { inRequest } from "./request-scope";
import { agreeTerms } from "./agree-terms";

// Board #385: cover art for callouts and projects from the app, through the website's own steps (src/lib/cover-upload.ts):
// hard cap while reading, type from the bytes, re-encoded to WebP, fingerprint recorded, file reserved before the
// database points to it, the old file deleted. Own desk only; the same roles as the website.
process.env.DATA_DIR = testDataDir("ft-api-v1-cover-upload-");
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
    `cu${n}@example.test`, `Cover ${n}`, `cuuser${n}`, now(), now(),
  ))!.id);
  await agreeTerms(id);
  const { issueAppSession } = await import("../src/lib/app-auth");
  const { accessToken } = await issueAppSession(id, "test");
  return { id, token: accessToken };
}

async function callout(desk: number) {
  const { q, now } = await import("../src/lib/db");
  return Number((await q.get<{ id: number }>("INSERT INTO collections (user_id, name, created_at) VALUES (?, ?, ?) RETURNING id", desk, `Callout ${++n}`, now()))!.id);
}
async function project(desk: number) {
  const { q, now } = await import("../src/lib/db");
  return Number((await q.get<{ id: number }>("INSERT INTO library_folders (user_id, name, created_at) VALUES (?, ?, ?) RETURNING id", desk, `Project ${++n}`, now()))!.id);
}

const photo = async (width = 64) => {
  const sharp = (await import("sharp")).default;
  return new Uint8Array(await sharp({ create: { width, height: 48, channels: 3, background: "#cc3366" } }).jpeg().toBuffer());
};

const form = async (bytes: Uint8Array) => {
  const f = new FormData();
  f.append("file", new File([bytes as BlobPart], "cover.jpg", { type: "image/jpeg" }));
  const encoded = new Response(f);
  return { body: await encoded.arrayBuffer(), type: encoded.headers.get("content-type")! };
};

type Kind = "collections" | "projects";
let ip = 0;
async function app(kind: Kind, id: number | string, token: string | null, method: "POST" | "DELETE", bytes?: Uint8Array) {
  const route = kind === "collections" ? await import("../src/app/api/v1/collections/[id]/art/route") : await import("../src/app/api/v1/projects/[id]/art/route");
  const headers: Record<string, string> = token ? { authorization: `Bearer ${token}` } : {};
  let body: ArrayBuffer | undefined;
  if (bytes) {
    const f = await form(bytes);
    body = f.body;
    headers["content-type"] = f.type;
  }
  const req = new Request(`http://localhost/api/v1/${kind}/${id}/art`, { method, body, headers });
  const ctx = { params: Promise.resolve({ id: String(id) }) } as never;
  const out = await inRequest(new Map(), `198.51.100.${++ip % 250}`, () => route[method](req, ctx));
  return out.answer as Response;
}

const artOf = async (kind: Kind, id: number) => {
  const { q } = await import("../src/lib/db");
  const table = kind === "collections" ? "collections" : "library_folders";
  return (await q.get<{ art_key: string | null }>(`SELECT art_key FROM ${table} WHERE id = ?`, id))!.art_key;
};
const stored = async (key: string) => {
  const { storage } = await import("../src/lib/storage");
  return (await (await storage()).head(key)) !== null;
};

test("signed out gets 401 on both routes", async () => {
  for (const kind of ["collections", "projects"] as const) {
    assert.equal((await app(kind, 1, null, "POST", await photo())).status, 401);
    assert.equal((await app(kind, 1, null, "DELETE")).status, 401);
  }
});

for (const kind of ["collections", "projects"] as const) {
  test(`${kind}: an upload is stored as WebP with its fingerprint, and answers the list's art link`, async () => {
    const me = await person();
    const id = kind === "collections" ? await callout(me.id) : await project(me.id);
    const res = await app(kind, id, me.token, "POST", await photo());
    assert.equal(res.status, 200);
    const key = (await artOf(kind, id))!;
    assert.match(key, kind === "collections" ? new RegExp(`^collection-art/${id}-[0-9a-f]{12}\\.webp$`) : new RegExp(`^folder-art/p${id}-[0-9a-f]{12}\\.webp$`));
    assert.ok(await stored(key));
    const { q } = await import("../src/lib/db");
    assert.ok(await q.get("SELECT 1 FROM file_digests WHERE file_key = ? AND status = 'ok'", key), "fingerprint recorded");
    const { artVersion } = await import("../src/lib/app-covers");
    assert.deepEqual(await res.json(), { art: `/api/v1/${kind}/${id}/art?v=${artVersion(key)}` });
  });

  test(`${kind}: a new cover replaces the old one, whose file is deleted; DELETE takes it off`, async () => {
    const me = await person();
    const id = kind === "collections" ? await callout(me.id) : await project(me.id);
    assert.equal((await app(kind, id, me.token, "POST", await photo())).status, 200);
    const first = (await artOf(kind, id))!;
    assert.equal((await app(kind, id, me.token, "POST", await photo(80))).status, 200);
    const second = (await artOf(kind, id))!;
    assert.notEqual(second, first);
    assert.equal(await stored(first), false, "old file deleted");
    const res = await app(kind, id, me.token, "DELETE");
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { art: null });
    assert.equal(await artOf(kind, id), null);
    assert.equal(await stored(second), false);
  });

  test(`${kind}: someone else's, missing or malformed ids get one 404, and nothing changes`, async () => {
    const owner = await person();
    const other = await person();
    const id = kind === "collections" ? await callout(owner.id) : await project(owner.id);
    for (const target of [id, 99_999_999, "1e3", "abc"]) {
      assert.equal((await app(kind, target, other.token, "POST", await photo())).status, 404, `POST ${target}`);
      assert.equal((await app(kind, target, other.token, "DELETE")).status, 404, `DELETE ${target}`);
    }
    assert.equal(await artOf(kind, id), null);
  });

  test(`${kind}: the website's refusals: no file, not an image, too big`, async () => {
    const me = await person();
    const id = kind === "collections" ? await callout(me.id) : await project(me.id);
    const route = kind === "collections" ? await import("../src/app/api/v1/collections/[id]/art/route") : await import("../src/app/api/v1/projects/[id]/art/route");
    const ctx = { params: Promise.resolve({ id: String(id) }) } as never;
    const send = async (body: BodyInit, type: string, length?: number) => {
      const headers: Record<string, string> = { authorization: `Bearer ${me.token}`, "content-type": type };
      if (length !== undefined) headers["content-length"] = String(length);
      const out = await inRequest(new Map(), `198.51.100.${++ip % 250}`, () => route.POST(new Request(`http://localhost/x`, { method: "POST", body, headers }), ctx));
      return out.answer as Response;
    };
    const empty = new FormData();
    empty.append("note", "no file");
    const e = new Response(empty);
    assert.equal((await send(await e.arrayBuffer(), e.headers.get("content-type")!)).status, 400);
    const text = await form(new TextEncoder().encode("not an image at all"));
    assert.equal((await send(text.body, text.type)).status, 415);
    assert.equal((await send("x", "multipart/form-data; boundary=x", 9 * 1024 * 1024)).status, 413, "refused from the declared length, before reading");
    assert.equal(await artOf(kind, id), null);
  });
}

// Board #425 (owner, 8 Dec): covers keep the quality uploaded. Stored once at up to 4000px, high quality, no metadata;
// ?size=original answers the stored bytes themselves; the upload cap is 4 MB, what the host really accepts.
async function getArt(kind: Kind, id: number, token: string, size: string) {
  const route = kind === "collections" ? await import("../src/app/api/v1/collections/[id]/art/route") : await import("../src/app/api/v1/projects/[id]/art/route");
  const req = new Request(`http://localhost/api/v1/${kind}/${id}/art?size=${size}`, { headers: { authorization: `Bearer ${token}` } });
  const ctx = { params: Promise.resolve({ id: String(id) }) } as never;
  return (await inRequest(new Map(), `198.51.100.${++ip % 250}`, () => route.GET(req, ctx))).answer as Response;
}

test("a cover keeps its size up to 4000px and ?size=original answers the stored bytes, no redirect, private", async () => {
  const sharp = (await import("sharp")).default;
  const { storage } = await import("../src/lib/storage");
  const me = await person();
  for (const kind of ["collections", "projects"] as const) {
    const id = kind === "collections" ? await callout(me.id) : await project(me.id);
    assert.equal((await app(kind, id, me.token, "POST", await photo(3000))).status, 200);
    const key = (await artOf(kind, id))!;
    const store = await storage();
    const head = (await store.head(key))!;
    const kept = await store.read(key, 0, head.size - 1);
    assert.equal((await sharp(kept).metadata()).width, 3000, `${kind}: not shrunk to 1000px any more`);

    const res = await getArt(kind, id, me.token, "original");
    assert.equal(res.status, 200, kind);
    assert.equal(res.headers.get("location"), null, `${kind}: no redirect`);
    assert.equal(res.headers.get("content-type"), "image/webp");
    assert.match(res.headers.get("cache-control") ?? "", /^private, max-age=\d+$/);
    assert.deepEqual(new Uint8Array(await res.arrayBuffer()), new Uint8Array(kept), `${kind}: the stored bytes, not re-encoded`);
  }
  const big = await project(me.id);
  assert.equal((await app("projects", big, me.token, "POST", await photo(4400))).status, 200);
  const store = await storage();
  const key = (await artOf("projects", big))!;
  const head = (await store.head(key))!;
  assert.equal((await sharp(await store.read(key, 0, head.size - 1)).metadata()).width, 4000, "over 4000px is brought down to 4000px");
});

test("?size=original keeps the same access check: another desk's cover is one 404", async () => {
  const me = await person();
  const other = await person();
  const id = await project(me.id);
  assert.equal((await app("projects", id, me.token, "POST", await photo())).status, 200);
  assert.equal((await getArt("projects", id, other.token, "original")).status, 404);
});

test("the upload cap is 4 MB, said in the refusal", async () => {
  const me = await person();
  const id = await project(me.id);
  const tooBig = new Uint8Array(4_000_001);
  tooBig.set(await photo());
  const res = await app("projects", id, me.token, "POST", tooBig);
  assert.equal(res.status, 413);
  assert.equal((await res.json()).error, "Images must be under 4 MB.");
  assert.equal(await artOf("projects", id), null);
});

test("stored images carry no metadata: GPS and camera details are stripped", async () => {
  const sharp = (await import("sharp")).default;
  const { optimizeImage, STORED_QUALITY, STORED_SIDE } = await import("../src/lib/image-optimize");
  const withGps = new Uint8Array(await sharp({ create: { width: 80, height: 60, channels: 3, background: "#123456" } })
    .withExif({ IFD0: { Make: "PhoneCo", Model: "X1" }, IFD3: { GPSLatitudeRef: "N", GPSLatitude: "5/1 33/1 0/1" } })
    .jpeg().toBuffer());
  assert.ok((await sharp(withGps).metadata()).exif, "the test photo really has EXIF");
  const out = await optimizeImage(withGps, STORED_SIDE, { quality: STORED_QUALITY });
  const meta = await sharp(out).metadata();
  assert.equal(meta.exif, undefined);
  assert.equal(meta.xmp, undefined);
});

test("?size=large is a 1080px WebP made at high quality from the full-size cover (board #425, option 1)", async () => {
  const sharp = (await import("sharp")).default;
  const { optimizeImage } = await import("../src/lib/image-optimize");
  const me = await person();
  const id = await project(me.id);
  // Noise, so quality shows in the bytes (a flat colour encodes the same at any quality).
  const noisy = new Uint8Array(await sharp({ create: { width: 1400, height: 1000, channels: 3, background: "#808080", noise: { type: "gaussian", mean: 128, sigma: 40 } } }).jpeg({ quality: 80 }).toBuffer());
  assert.equal((await app("projects", id, me.token, "POST", noisy)).status, 200);
  const res = await getArt("projects", id, me.token, "large");
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("location"), null);
  const large = new Uint8Array(await res.arrayBuffer());
  assert.equal((await sharp(large).metadata()).width, 1080);
  const { storage } = await import("../src/lib/storage");
  const key = (await artOf("projects", id))!;
  const store = await storage();
  const src = await store.read(key, 0, (await store.head(key))!.size - 1);
  const atDefault = await optimizeImage(src, 1080);
  assert.ok(large.byteLength > atDefault.byteLength, "encoded above the default quality");
});
