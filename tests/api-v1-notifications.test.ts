import { test } from "node:test";
import assert from "node:assert/strict";
import { testDataDir } from "./test-db";
import { inRequest } from "./request-scope";

// The app's Notifications screen (board #324): bearer only, the website bell's list for this person, only the Notice
// fields, links that stay on FloorTest, the full history in pages, and a mark-read that touches only the caller's state.
process.env.DATA_DIR = testDataDir("ft-api-v1-notifications-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.S3_BUCKET;
delete process.env.SCAN_URL;
delete process.env.RESEND_API_KEY;
delete process.env.VERCEL_ENV;
delete process.env.ADMIN_EMAILS;

let serial = 0;
async function desk(plan = "pro") {
  const { q, now } = await import("../src/lib/db");
  const t = now();
  const n = ++serial;
  return Number((await q.get<{ id: number }>(
    "INSERT INTO users (email, password_hash, name, handle, plan, kind, tz, created_at, email_verified_at) VALUES (?, 'h', ?, ?, ?, 'dj', 'UTC', ?, ?) RETURNING id",
    `notices${n}@example.test`, `Notices ${n}`, `noticesdesk${n}`, plan, t, t,
  ))!.id);
}

async function announce(user: number, title: string, href: string) {
  const { q, now } = await import("../src/lib/db");
  const id = Number((await q.get<{ id: number }>("INSERT INTO announcements (title, body, href, created_at) VALUES (?, 'b', ?, ?) RETURNING id", title, href, now()))!.id);
  await q.run("INSERT INTO announcement_recipients (announcement_id, user_id) VALUES (?, ?)", id, user);
}

const req = (token: string | null, method: "GET" | "POST", body?: unknown) =>
  new Request("http://localhost/api/v1/notifications", {
    method,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const run = async (fn: () => Promise<Response>, ip = "203.0.113.80") => (await inRequest(new Map(), ip, fn)).answer as Response;

async function signedIn(id: number) {
  const { issueAppSession } = await import("../src/lib/app-auth");
  const terms = await import("../src/app/api/v1/terms/route");
  const { accessToken } = await issueAppSession(id, "test");
  const termsReq = (body?: unknown) => new Request("http://localhost/api/v1/terms", {
    method: body === undefined ? "GET" : "POST",
    headers: { authorization: `Bearer ${accessToken}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const state = await (await run(async () => terms.GET(termsReq()))).json();
  await run(async () => terms.POST(termsReq({ tick: true, hash: state.hash })));
  return accessToken;
}

const list = async (token: string | null) => {
  const { GET } = await import("../src/app/api/v1/notifications/route");
  return run(async () => GET(req(token, "GET")));
};
const mark = async (token: string | null, body: unknown) => {
  const { POST } = await import("../src/app/api/v1/notifications/route");
  return run(async () => POST(req(token, "POST", body)));
};

test("signed out, or with a bad token, gets the same 401 as the other app routes", async () => {
  for (const token of [null, "not-a-token"]) {
    for (const res of [await list(token), await mark(token, {})]) {
      assert.equal(res.status, 401);
      assert.deepEqual(await res.json(), { error: "Sign in again." });
    }
  }
});

test("the list is the bell's, with only the Notice fields, no-store, and links that never leave the site", async () => {
  const me = await desk();
  const other = await desk();
  await announce(me, "Safe", "/dashboard/plans");
  await announce(me, "Other site", "https://evil.example/x");
  await announce(me, "Protocol relative", "//evil.example");
  await announce(me, "Script", "javascript:alert(1)");
  await announce(me, "Backslash", "/\\evil.example");
  await announce(other, "Not mine", "/dashboard/plans");
  const res = await list(await signedIn(me));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "no-store");
  const data = await res.json();
  assert.deepEqual(Object.keys(data).sort(), ["items", "next", "unread"]);
  const titles = data.items.map((n: { title: string }) => n.title);
  assert.ok(!titles.includes("Not mine"), "another desk's announcement never shows");
  for (const n of data.items) {
    assert.deepEqual(Object.keys(n).sort(), ["at", "detail", "href", "id", "title", "tone", "unread"]);
    assert.match(n.href, /^\/(?![/\\])/, `${n.title} stays on the site`);
  }
  const href = (t: string) => data.items.find((n: { title: string }) => n.title === t).href;
  assert.equal(href("Safe"), "/dashboard/plans");
  for (const t of ["Other site", "Protocol relative", "Script", "Backslash"]) assert.equal(href(t), "/dashboard/review", t);
  assert.equal(data.unread, data.items.filter((n: { unread: boolean }) => n.unread).length);
});

test("opening marks seen, clear marks read and keeps the history, and the body can't touch anyone else's bell", async () => {
  const { q } = await import("../src/lib/db");
  const me = await desk();
  const other = await desk();
  await announce(me, "Hello", "/dashboard/review");
  await announce(other, "Theirs", "/dashboard/review");
  const token = await signedIn(me);
  const otherToken = await signedIn(other);
  assert.ok((await (await list(token)).json()).unread >= 1);

  const seen = await mark(token, { user_id: other, account_id: other, clear: "yes" });
  assert.deepEqual(await seen.json(), { ok: true });
  const after = await (await list(token)).json();
  assert.equal(after.unread, 0, "opening marks everything seen");
  assert.ok(after.items.some((n: { title: string }) => n.title === "Hello"));
  const theirs = await q.get<{ s: number | null }>("SELECT notifications_seen_at AS s FROM users WHERE id = ?", other);
  assert.equal(theirs?.s ?? null, null, "the other desk's bell is untouched");
  assert.ok((await (await list(otherToken)).json()).unread >= 1);

  await mark(token, { clear: true });
  const cleared = await (await list(token)).json();
  assert.ok(cleared.items.some((n: { title: string; unread: boolean }) => n.title === "Hello" && !n.unread), "clear keeps the row, read");
});

test("the full history comes a page at a time: no row twice, none skipped, next is null at the end", async () => {
  const { q } = await import("../src/lib/db");
  const me = await desk();
  const t0 = 1_700_000_000_000;
  // 7 rows: two share a time, so a page edge on them must keep them together.
  for (const [i, at] of [t0, t0 + 1, t0 + 2, t0 + 2, t0 + 3, t0 + 4, t0 + 5].entries()) {
    const id = Number((await q.get<{ id: number }>("INSERT INTO announcements (title, body, href, created_at) VALUES (?, 'b', '/dashboard/review', ?) RETURNING id", `Page ${i}`, at))!.id);
    await q.run("INSERT INTO announcement_recipients (announcement_id, user_id) VALUES (?, ?)", id, me);
  }
  const token = await signedIn(me);
  const page = async (qs: string) => {
    const { GET } = await import("../src/app/api/v1/notifications/route");
    return run(async () => GET(new Request(`http://localhost/api/v1/notifications${qs}`, { headers: { authorization: `Bearer ${token}` } })));
  };
  const seen: string[] = [];
  let next: number | null = null;
  let pages = 0;
  do {
    const res = await page(`?limit=3${next === null ? "" : `&before=${next}`}`);
    assert.equal(res.status, 200);
    const data = await res.json();
    seen.push(...data.items.filter((n: { title: string }) => n.title.startsWith("Page ")).map((n: { title: string }) => n.title));
    next = data.next;
    pages++;
  } while (next !== null && pages < 10);
  assert.equal(next, null, "the last page says so");
  assert.deepEqual([...seen].sort(), ["Page 0", "Page 1", "Page 2", "Page 3", "Page 4", "Page 5", "Page 6"], "every row once");
  for (const bad of ["?limit=0", "?limit=101", "?limit=x", "?before=-1", "?before=1e3", "?before=5", "?before=5.x.1", "?before=5.a", "?before=5.a.1.2"]) assert.equal((await page(bad)).status, 400, bad);
});

test("rows from different sources at the very same time page through exactly once", async () => {
  const { q } = await import("../src/lib/db");
  const me = await desk();
  const at = 1_700_000_500_000;
  const want: string[] = [];
  for (let i = 0; i < 5; i++) {
    const id = Number((await q.get<{ id: number }>("INSERT INTO announcements (title, body, href, created_at) VALUES (?, 'b', '/dashboard/review', ?) RETURNING id", `Same ${i}`, at))!.id);
    await q.run("INSERT INTO announcement_recipients (announcement_id, user_id) VALUES (?, ?)", id, me);
    want.push(`Same ${i}`);
    await q.run("INSERT INTO account_log (user_id, action, detail, created_at) VALUES (?, 'link_rerouted', ?, ?)", me, `Spot ${i} (closed)`, at);
    want.push(`Your link now goes to Spot ${i}`);
  }
  const token = await signedIn(me);
  const { GET } = await import("../src/app/api/v1/notifications/route");
  const titles: string[] = [];
  let next: string | null = null;
  for (let pages = 0; pages < 20; pages++) {
    const qs: string = `?limit=3${next === null ? "" : `&before=${encodeURIComponent(next)}`}`;
    const res: Response = await run(async () => GET(new Request(`http://localhost/api/v1/notifications${qs}`, { headers: { authorization: `Bearer ${token}` } })));
    const data: { items: { title: string; tone: string }[]; next: string | null } = await res.json();
    assert.ok(data.items.filter((n: { tone: string }) => n.tone !== "alert").length <= 3, "a page never holds more than its limit");
    titles.push(...data.items.map((n: { title: string }) => n.title).filter((t: string) => t.startsWith("Same ") || t.startsWith("Your link now goes to Spot")));
    next = data.next;
    if (next === null) break;
  }
  assert.equal(next, null);
  assert.deepEqual([...titles].sort(), [...want].sort(), "all ten, each once, across pages of three");
});

test("the approval alert follows the website's rule: an approver sees it, a Member doesn't", async () => {
  const { q, now } = await import("../src/lib/db");
  const { notificationsFor } = await import("../src/lib/notifications");
  const label = await desk("team");
  const member = await desk();
  const t = now();
  await q.run("INSERT INTO switches (key, on_, updated_at) VALUES ('teams', 1, ?) ON CONFLICT (key) DO UPDATE SET on_ = 1", t);
  await q.run("INSERT INTO account_members (account_id, user_id, role, created_at) VALUES (?, ?, 'member', ?)", label, member, t);
  const sender = Number((await q.get<{ id: number }>("INSERT INTO senders (user_id, email, name, created_at) VALUES (?, ?, 'S', ?) RETURNING id", label, `held${label}@send.io`, t))!.id);
  await q.run("INSERT INTO held_replies (account_id, author_id, sender_id, body, created_at) VALUES (?, ?, ?, 'hi', ?)", label, member, sender, t);
  const row = await q.get<Record<string, unknown>>("SELECT * FROM users WHERE id = ?", label);
  const base = { ...row, id: label } as never as import("../src/lib/db").User;
  const asOwner = await notificationsFor({ ...base, actor_id: label, role: "owner" });
  const asMember = await notificationsFor({ ...base, actor_id: member, role: "member" });
  assert.ok(asOwner.items.some((n) => n.id === "held"), "the owner approves, so sees it");
  assert.ok(!asMember.items.some((n) => n.id === "held"), "a Member doesn't");
});

test("the app route reads the list as the signed-in desk owner, like every app session today", async () => {
  const fs = await import("node:fs/promises");
  const src = await fs.readFile(new URL("../src/app/api/v1/notifications/route.ts", import.meta.url), "utf8");
  assert.match(src, /const u = await appDesk\(req, "member"\);[\s\S]*notificationsFor\(u, \{ before, limit \}\)/);
  assert.match(src, /markBell\(u\)/);
});
