import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import type { NextResponse } from "next/server";
import { agreeTerms } from "./agree-terms";
import { stubBrowserParts } from "./browser-parts";
import { inRequest } from "./request-scope";
import { testDataDir } from "./test-db";

// The number on Queue in the menu, read from the desk's real layout: the open desk's own for an A&R / Admin, a Member and
// staff viewing it, before and after a switch; and a staff view changes nothing.
process.env.DATA_DIR = testDataDir("ft-menu-number-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
process.env.ADMIN_EMAILS = "menu-staff@example.test";
delete process.env.DATABASE_URL;
delete process.env.S3_BUCKET;
delete process.env.RESEND_API_KEY;
delete process.env.VERCEL_ENV;

stubBrowserParts();

const IP = "203.0.113.95";
type Jar = Map<string, string>;

async function person(name: string) {
  const { q } = await import("../src/lib/db");
  const { createSession } = await import("../src/lib/auth");
  const t = Date.now();
  const id = Number((await q.get<{ id: number }>(
    "INSERT INTO users (email, password_hash, name, handle, plan, kind, tz, created_at, email_verified_at, totp_enabled_at) VALUES (?, 'h', ?, ?, 'team', 'dj', 'UTC', ?, ?, ?) RETURNING id",
    `menu-${name.toLowerCase()}@example.test`, name, `menu${name.toLowerCase()}`, t, t, t,
  ))!.id);
  await agreeTerms(id);
  const jar: Jar = new Map();
  await inRequest(jar, IP, () => createSession(id));
  return { id, jar };
}

/** `n` tracks waiting on a desk. Returns the last one's id. */
async function waiting(desk: number, n: number) {
  const { q } = await import("../src/lib/db");
  const t = Date.now();
  const sender = Number((await q.get<{ id: number }>("INSERT INTO senders (user_id, email, name, created_at) VALUES (?, ?, 'S', ?) RETURNING id", desk, `menu-sender-${desk}@example.test`, t))!.id);
  let id = 0;
  for (let i = 0; i < n; i++)
    id = Number((await q.get<{ id: number }>(
      "INSERT INTO tracks (user_id, sender_id, token, title, artist, original_name, mime, size, created_at) VALUES (?, ?, ?, 'T', 'A', 't.wav', 'audio/wav', 1, ?) RETURNING id",
      desk, sender, `menu-${desk}-${i}`, t,
    ))!.id);
  return id;
}

/** A page opened from this browser: every number the layout hands to the menu and the phone tabs, and the open desk's name. */
async function menu(jar: Jar) {
  const { readMarker, READ_HEADER } = await import("../src/lib/read-marker");
  const { default: Layout } = await import("../src/app/dashboard/layout");
  const { answer, redirect } = await inRequest(jar, IP, () => Layout({ children: null }), { dropAfter: true, sent: { [READ_HEADER]: readMarker() } });
  assert.equal(redirect, undefined, "the desk opens");
  const page = JSON.stringify(answer);
  return { numbers: [...page.matchAll(/"needsReview":(\d+)/g)].map((m) => Number(m[1])), desk: page.match(/"desk":"([^"]*)"/)?.[1] ?? null, page };
}

async function desks() {
  const { q } = await import("../src/lib/db");
  const t = Date.now();
  await q.run("INSERT INTO switches (key, on_, updated_at) VALUES ('teams', 1, ?) ON CONFLICT (key) DO UPDATE SET on_ = 1", t);
  const [owner, admin, member, staff] = [await person("Olive"), await person("Ada"), await person("Mina"), await person("Staff")];
  for (const [who, role] of [[admin, "admin"], [member, "member"]] as const)
    await q.run("INSERT INTO account_members (account_id, user_id, role, created_at) VALUES (?, ?, ?, ?)", owner.id, who.id, role, t);
  const track = await waiting(owner.id, 3);
  await waiting(admin.id, 1);
  await waiting(member.id, 2);
  await waiting(staff.id, 4);
  return { owner, admin, member, staff, track };
}

let made: ReturnType<typeof desks> | undefined;
const theDesks = () => (made ??= desks());

test("on a team's desk an A&R / Admin and a Member see that desk's Queue number; back on their own, their own", async () => {
  const { setDesk } = await import("../src/lib/auth");
  const d = await theDesks();
  for (const [who, own, name] of [[d.admin, 1, "admin"], [d.member, 2, "member"]] as const) {
    const on = async (desk: number | null) => {
      await inRequest(who.jar, IP, () => setDesk(desk));
      const { numbers, desk: open } = await menu(who.jar);
      return { numbers, open };
    };
    assert.deepEqual(await on(null), { numbers: [own, own], open: null }, `${name}: their own desk`);
    assert.deepEqual(await on(d.owner.id), { numbers: [3, 3], open: "Olive" }, `${name}: the team's desk`);
    assert.deepEqual(await on(null), { numbers: [own, own], open: null }, `${name}: back on their own`);
  }
  assert.deepEqual((await menu(d.owner.jar)).numbers, [3, 3], "the owner");
});

test("staff viewing a customer's desk see that desk's Queue number, and an answer from there changes nothing", async () => {
  const { q } = await import("../src/lib/db");
  const { signViewAs, VIEW_AS_COOKIE } = await import("../src/lib/auth");
  const { clearDecision, decideTrack } = await import("../src/app/dashboard/actions/review");
  const { readMarker, READ_HEADER } = await import("../src/lib/read-marker");
  const d = await theDesks();
  const t = Date.now();
  assert.deepEqual((await menu(d.staff.jar)).numbers, [4, 4], "their own desk before the view");
  const session = crypto.randomBytes(32).toString("hex");
  await q.run("INSERT INTO admin_sessions (token_hash, user_id, expires_at, created_at, last_seen_at) VALUES (?,?,?,?,?)", session, d.staff.id, t + 3_600_000, t, t);
  const jar: Jar = new Map(d.staff.jar);
  jar.set(VIEW_AS_COOKIE, signViewAs(d.staff.id, d.owner.id, session, process.env.APP_SECRET!));

  const seen = await menu(jar);
  assert.deepEqual(seen.numbers, [3, 3], "the customer's number, not their own");
  assert.match(seen.page, /Read-only: changes are blocked\./);
  assert.ok(seen.page.includes("menuolive"), "the notice names the desk");

  for (const change of [() => decideTrack(d.track, "kept"), () => clearDecision(d.track)])
    assert.equal((await inRequest(jar, IP, change, { dropAfter: true })).redirect, "/dashboard/floor?readonly=1");
  assert.equal((await q.get<{ decision: string | null }>("SELECT decision FROM tracks WHERE id = ?", d.track))!.decision, null, "still waiting");
  assert.deepEqual((await menu(jar)).numbers, [3, 3], "the number stays");

  // "Exit view" ends the view in the browser, and the menu is back on their own number.
  const { GET: exitView } = await import("../src/app/dashboard/exit-view/route");
  const left = (await inRequest(jar, IP, () => exitView(), { dropAfter: true, sent: { [READ_HEADER]: readMarker() } })).answer as NextResponse;
  assert.match(left.headers.get("location")!, new RegExp(`/admin/accounts/${d.owner.id}$`));
  assert.equal(left.cookies.get(VIEW_AS_COOKIE)?.value, "");
  jar.delete(VIEW_AS_COOKIE);
  assert.deepEqual((await menu(jar)).numbers, [4, 4], "their own again");
});
