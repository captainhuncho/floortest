import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { testDataDir } from "./test-db";
import { inRequest } from "./request-scope";

// The app's New project: bearer only, owner or admin, the desk from the session, the website's name rules and its
// fixed cap of 100 (no plan wording), only `name` read, and a per-person limit.
process.env.DATA_DIR = testDataDir("ft-api-v1-project-create-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.S3_BUCKET;
delete process.env.SCAN_URL;
delete process.env.RESEND_API_KEY;
delete process.env.VERCEL_ENV;
delete process.env.ADMIN_EMAILS;

let serial = 0;
async function desk(plan = "free") {
  const { q, now } = await import("../src/lib/db");
  const t = now();
  const n = ++serial;
  return Number((await q.get<{ id: number }>(
    "INSERT INTO users (email, password_hash, name, handle, plan, kind, tz, created_at, email_verified_at) VALUES (?, 'h', ?, ?, ?, 'dj', 'UTC', ?, ?) RETURNING id",
    `project${n}@example.test`, `Project ${n}`, `projectdesk${n}`, plan, t, t,
  ))!.id);
}

const req = (token: string | null, route: string, method = "GET", body?: unknown) =>
  new Request(`http://localhost${route}`, {
    method,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), "content-type": "application/json" },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });
const run = async (fn: () => Promise<Response>) => (await inRequest(new Map(), "203.0.113.81", fn)).answer as Response;

async function signedIn(id: number) {
  const { issueAppSession } = await import("../src/lib/app-auth");
  const terms = await import("../src/app/api/v1/terms/route");
  const { accessToken } = await issueAppSession(id, "test");
  const state = await (await run(async () => terms.GET(req(accessToken, "/api/v1/terms")))).json();
  await run(async () => terms.POST(req(accessToken, "/api/v1/terms", "POST", { tick: true, hash: state.hash })));
  return accessToken;
}

const list = async (token: string | null) => run(async () => (await import("../src/app/api/v1/projects/route")).GET(req(token, "/api/v1/projects")));
const make = async (token: string | null, body: unknown) => run(async () => (await import("../src/app/api/v1/projects/route")).POST(req(token, "/api/v1/projects", "POST", body)));

test("signed out gets the same 401", async () => {
  const res = await make(null, { name: "x" });
  assert.equal(res.status, 401);
  assert.deepEqual(await res.json(), { error: "Sign in again." });
});

test("a new project lands on the caller's own desk, empty, in the list's shape; the plan doesn't matter", async () => {
  const { q } = await import("../src/lib/db");
  const me = await desk("free");
  const other = await desk();
  const token = await signedIn(me);
  const before = await (await list(token)).json();
  assert.equal(before.canCreate, true, "a free plan can make projects, as on the website");
  assert.equal(before.maxProjects, 100);
  const res = await make(token, { name: "  Summer   edits  ", userId: other, user_id: other });
  assert.equal(res.status, 201);
  const { project } = await res.json();
  assert.equal(project.name, "Summer edits");
  assert.deepEqual([project.tracks, project.duration, project.art], [0, 0, null]);
  assert.deepEqual(Object.keys(project).sort(), ["art", "createdAt", "duration", "folderId", "id", "name", "tracks"]);
  assert.equal((await q.get<{ user_id: number }>("SELECT user_id FROM library_folders WHERE id = ?", project.id))!.user_id, me);
  assert.equal(await q.count("SELECT COUNT(*) AS n FROM library_folders WHERE user_id = ?", other), 0);
});

test("bad bodies are refused in the website's words", async () => {
  const token = await signedIn(await desk());
  for (const body of [{ name: 5 }, { name: null }, "not json", [1]]) {
    const res = await make(token, body);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.deepEqual(await res.json(), { error: "Give the project a name." });
  }
});

test("no name, or a blank one, gets the next FloorTest Project NN for that desk only", async () => {
  const { q, now } = await import("../src/lib/db");
  const me = await desk();
  const other = await desk();
  await q.run("INSERT INTO library_folders (user_id, name, created_at) VALUES (?, ?, ?)", other, "FloorTest Project 41", now());
  const token = await signedIn(me);
  const names: string[] = [];
  for (const body of [{}, { name: "   " }, { name: "\u0000" }]) {
    const res = await make(token, body);
    assert.equal(res.status, 201, JSON.stringify(body));
    names.push((await res.json()).project.name);
  }
  assert.deepEqual(names, ["FloorTest Project 01", "FloorTest Project 02", "FloorTest Project 03"]);
  // It carries on from the highest default name, ignoring other names; 100 and up are not padded.
  await q.run("INSERT INTO library_folders (user_id, name, created_at) VALUES (?, ?, ?)", me, "FloorTest Project 99", now());
  await q.run("INSERT INTO library_folders (user_id, name, created_at) VALUES (?, ?, ?)", me, "FloorTest Project 7 remix", now());
  assert.equal((await (await make(token, {})).json()).project.name, "FloorTest Project 100");
  assert.equal((await (await make(token, { name: "" })).json()).project.name, "FloorTest Project 101");
});

test("at 100 projects the app is told so in the website's words, with nothing about plans", async () => {
  const { q, now } = await import("../src/lib/db");
  const me = await desk();
  for (let i = 0; i < 100; i++) await q.run("INSERT INTO library_folders (user_id, name, created_at) VALUES (?, ?, ?)", me, `p${i}`, now());
  const token = await signedIn(me);
  assert.equal((await (await list(token)).json()).canCreate, false);
  const res = await make(token, { name: "one more" });
  assert.equal(res.status, 409);
  const { error } = await res.json();
  assert.equal(error, "You can have up to 100 projects.");
  assert.doesNotMatch(error, /\bplan|upgrade|\bbuy|\bpro\b|subscri/i);
});

test("making projects is limited per person: the 31st in an hour is refused with a retry time", async () => {
  const token = await signedIn(await desk());
  for (let i = 0; i < 30; i++) assert.equal((await make(token, { name: `n${i}` })).status, 201);
  const res = await make(token, { name: "again" });
  assert.equal(res.status, 429);
  assert.equal(res.headers.get("retry-after"), "3600");
});

test("control characters in a name are dropped, never a server error; a name of only those gets a default name", async () => {
  const token = await signedIn(await desk());
  const res = await make(token, { name: "a\u0000b\u0007\u001fc\u007f" });
  assert.equal(res.status, 201);
  assert.equal((await res.json()).project.name, "a b c");
  for (const name of ["\u0000", "\u0000\u001f\u007f", " \t\n "]) {
    const blank = await make(token, { name });
    assert.equal(blank.status, 201, JSON.stringify(name));
    assert.match((await blank.json()).project.name, /^FloorTest Project \d{2,}$/);
  }
});

test("projects made at the same moment can't pass the cap of 100", async () => {
  const { q, now } = await import("../src/lib/db");
  const { createFolder } = await import("../src/lib/library");
  const me = await desk();
  for (let i = 0; i < 98; i++) await q.run("INSERT INTO library_folders (user_id, name, created_at) VALUES (?, ?, ?)", me, `p${i}`, now());
  const results = await Promise.allSettled([1, 2, 3, 4].map((i) => createFolder({ id: me, actor_id: me }, `race ${i}`)));
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 2);
  assert.equal(await q.count("SELECT COUNT(*) AS n FROM library_folders WHERE user_id = ?", me), 100);
});

test("the answer after making a project never assumes the row is still there", () => {
  // A teammate can delete it between the save and the re-read; the route answers 404 then, never 201 with nothing.
  const src = fs.readFileSync(new URL("../src/app/api/v1/projects/route.ts", import.meta.url), "utf8");
  const post = src.slice(src.indexOf("export async function POST"));
  assert.doesNotMatch(post, /\.find\([^)]*\)\)?!/, "no non-null assertion on the re-read");
  assert.match(post, /if \(!project\) return fail\("That project isn't there any more\.", 404\)/);
});
