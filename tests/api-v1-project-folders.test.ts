import { test } from "node:test";
import assert from "node:assert/strict";
import { testDataDir } from "./test-db";
import { inRequest } from "./request-scope";

// Project folders in the app (board #375, #382): the list shows the desk's project folders and each project's folder;
// POST /api/v1/project-folders makes one; PATCH /api/v1/projects/:id renames and/or moves a project. Only the
// session's own desk, only project-kind folders, the website's name rules.
process.env.DATA_DIR = testDataDir("ft-api-v1-project-folders-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.S3_BUCKET;
delete process.env.SCAN_URL;
delete process.env.RESEND_API_KEY;
delete process.env.VERCEL_ENV;
delete process.env.ADMIN_EMAILS;

let serial = 0;
async function desk() {
  const { q, now } = await import("../src/lib/db");
  const t = now();
  const n = ++serial;
  return Number((await q.get<{ id: number }>(
    "INSERT INTO users (email, password_hash, name, handle, plan, kind, tz, created_at, email_verified_at) VALUES (?, 'h', ?, ?, 'free', 'dj', 'UTC', ?, ?) RETURNING id",
    `pfolder${n}@example.test`, `Folder ${n}`, `pfolderdesk${n}`, t, t,
  ))!.id);
}

async function project(owner: number, name: string) {
  const { q, now } = await import("../src/lib/db");
  return Number((await q.get<{ id: number }>("INSERT INTO library_folders (user_id, name, created_at) VALUES (?, ?, ?) RETURNING id", owner, name, now()))!.id);
}

async function deskFolder(owner: number, kind: "project" | "callout", name: string) {
  const { createDeskFolder } = await import("../src/lib/desk-folders");
  return Number(await createDeskFolder({ id: owner, actor_id: owner } as never, kind, name));
}

const req = (token: string | null, route: string, method = "GET", body?: unknown) =>
  new Request(`http://localhost${route}`, {
    method,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), "content-type": "application/json" },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });
const run = async (fn: () => Promise<Response>) => (await inRequest(new Map(), "203.0.113.91", fn)).answer as Response;

async function signedIn(id: number) {
  const { issueAppSession } = await import("../src/lib/app-auth");
  const terms = await import("../src/app/api/v1/terms/route");
  const { accessToken } = await issueAppSession(id, "test");
  const state = await (await run(async () => terms.GET(req(accessToken, "/api/v1/terms")))).json();
  await run(async () => terms.POST(req(accessToken, "/api/v1/terms", "POST", { tick: true, hash: state.hash })));
  return accessToken;
}

const params = (id: string) => ({ params: Promise.resolve({ id }) }) as never;
const list = async (token: string | null) => run(async () => (await import("../src/app/api/v1/projects/route")).GET(req(token, "/api/v1/projects")));
const newFolder = async (token: string | null, body: unknown) =>
  run(async () => (await import("../src/app/api/v1/project-folders/route")).POST(req(token, "/api/v1/project-folders", "POST", body)));
const patch = async (token: string | null, id: string | number, body: unknown) =>
  run(async () => (await import("../src/app/api/v1/projects/[id]/route")).PATCH(req(token, `/api/v1/projects/${id}`, "PATCH", body), params(String(id))));

test("signed out gets the same 401 on both writes", async () => {
  assert.equal((await newFolder(null, { name: "x" })).status, 401);
  assert.equal((await patch(null, 1, { name: "x" })).status, 401);
});

test("a new folder lands on the caller's desk and shows in the list with its count; blank names are refused", async () => {
  const me = await desk();
  const token = await signedIn(me);
  const res = await newFolder(token, { name: "  Club   tools  " });
  assert.equal(res.status, 201);
  const { folder } = await res.json();
  assert.deepEqual(Object.keys(folder).sort(), ["art", "count", "createdAt", "id", "name"]);
  assert.deepEqual([folder.name, folder.count, folder.art], ["Club tools", 0, null]);
  const odd = await newFolder(token, { name: "a\u0000b\u0007c\u007f" });
  assert.equal(odd.status, 201, "control characters are dropped, never a server error");
  assert.equal((await odd.json()).folder.name, "a b c");
  for (const body of [{ name: "   " }, {}, { name: 5 }, "not json", { name: "\u0000" }, { name: "\u0000\u001f\u007f" }]) {
    const bad = await newFolder(token, body);
    assert.equal(bad.status, 400, JSON.stringify(body));
    assert.deepEqual(await bad.json(), { error: "Give the folder a name." });
  }
  const body = await (await list(token)).json();
  assert.equal(body.folders.length, 2);
  assert.ok(body.folders.some((f: { id: number }) => f.id === folder.id));
});

test("rename and move: into a folder, the list shows it, back out with null", async () => {
  const me = await desk();
  const token = await signedIn(me);
  const p = await project(me, "Old name");
  const f = await deskFolder(me, "project", "Edits");

  const renamed = await patch(token, p, { name: "  New   name " });
  assert.equal(renamed.status, 200);
  assert.deepEqual((await renamed.json()).project.name, "New name");

  const moved = await patch(token, p, { folderId: f });
  assert.equal(moved.status, 200);
  assert.equal((await moved.json()).project.folderId, f);
  const after = await (await list(token)).json();
  assert.equal(after.projects.find((x: { id: number }) => x.id === p).folderId, f);
  assert.equal(after.folders.find((x: { id: number }) => x.id === f).count, 1);

  const both = await patch(token, p, { name: "Both", folderId: null });
  assert.equal(both.status, 200);
  const { project: out } = await both.json();
  assert.deepEqual([out.name, out.folderId], ["Both", null]);
});

test("another desk's project, another desk's folder, or a callout folder is 404, and nothing changes", async () => {
  const { q } = await import("../src/lib/db");
  const me = await desk();
  const other = await desk();
  const token = await signedIn(me);
  const mine = await project(me, "Mine");
  const theirs = await project(other, "Theirs");
  const theirFolder = await deskFolder(other, "project", "Their folder");
  const callout = await deskFolder(me, "callout", "Callout folder");

  const r1 = await patch(token, theirs, { name: "Taken" });
  assert.equal(r1.status, 404);
  assert.deepEqual(await r1.json(), { error: "That project isn't there any more." });
  for (const folderId of [theirFolder, callout, 999999, "1", -1, 1.5]) {
    const r = await patch(token, mine, { name: "Should not stick", folderId });
    assert.equal(r.status, 404, JSON.stringify(folderId));
    assert.deepEqual(await r.json(), { error: "That folder isn't there any more." });
  }
  const row = await q.get<{ name: string; desk_folder_id: number | null }>("SELECT name, desk_folder_id FROM library_folders WHERE id = ?", mine);
  assert.deepEqual({ ...row }, { name: "Mine", desk_folder_id: null });
  assert.equal((await q.get<{ name: string }>("SELECT name FROM library_folders WHERE id = ?", theirs))!.name, "Theirs");
  assert.equal((await patch(token, "abc", { name: "x" })).status, 404);
});

test("PATCH needs a name or a folderId; a blank name is refused in the website's words", async () => {
  const me = await desk();
  const token = await signedIn(me);
  const p = await project(me, "P");
  for (const body of [{}, { other: 1 }, "not json", [1]]) {
    const r = await patch(token, p, body);
    assert.equal(r.status, 400, JSON.stringify(body));
    assert.deepEqual(await r.json(), { error: "Send a name or a folderId." });
  }
  for (const name of ["   ", "\u0000", 5, null]) {
    const r = await patch(token, p, { name });
    assert.equal(r.status, 400, JSON.stringify(name));
    assert.deepEqual(await r.json(), { error: "Give the project a name." });
  }
});

test("both writes are limited per person: the 31st in a minute is refused", async () => {
  const me = await desk();
  const token = await signedIn(me);
  const p = await project(me, "P");
  for (let i = 0; i < 30; i++) assert.equal((await patch(token, p, { name: `n${i}` })).status, 200);
  assert.equal((await patch(token, p, { name: "again" })).status, 429);
  assert.equal((await newFolder(token, { name: "again" })).status, 429);
});
