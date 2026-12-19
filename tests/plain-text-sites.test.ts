import { test } from "node:test";
import assert from "node:assert/strict";
import { agreeTerms } from "./agree-terms";
import { testDataDir } from "./test-db";
import { form, inRequest } from "./request-scope";

// Text people type is saved through the real code and read back as plain text.
process.env.DATA_DIR = testDataDir("ft-plain-text-sites-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.RESEND_API_KEY;
delete process.env.S3_BUCKET;
delete process.env.TURNSTILE_SITE_KEY;
delete process.env.TURNSTILE_SECRET_KEY;
delete process.env.VERCEL_ENV;

const PAYLOAD = "<script>x</script> [a](https://evil.example) \u202E\u0000";
const PLAIN = "<script>x</script> [a](https://evil.example)";
const IP = "203.0.113.120";

let n = 0;
async function desk() {
  const { q, now } = await import("../src/lib/db");
  const { createSession } = await import("../src/lib/auth");
  const k = ++n;
  const id = Number(
    (await q.get<{ id: number }>(
      "INSERT INTO users (email, password_hash, name, handle, plan, kind, tz, created_at, email_verified_at) VALUES (?, 'h', ?, ?, 'free', 'dj', 'UTC', ?, ?) RETURNING id",
      `plain${k}@example.test`, `Plain ${k}`, `plainuser${k}`, now(), now(),
    ))!.id,
  );
  await agreeTerms(id);
  const jar = new Map<string, string>();
  await inRequest(jar, IP, () => createSession(id));
  const sender = (await q.get<{ id: number }>("INSERT INTO senders (user_id, email, name, created_at) VALUES (?, ?, 'S', ?) RETURNING id", id, `s${k}@example.test`, now()))!.id;
  const track = (await q.get<{ id: number }>(
    "INSERT INTO tracks (user_id, sender_id, title, artist, token, file_key, original_name, mime, size, created_at) VALUES (?,?,'T','A',?,'k','t.wav','audio/wav',1,?) RETURNING id",
    id, sender, `tok-plain-${k}`, now(),
  ))!.id;
  return { id, jar, sender, track, handle: `plainuser${k}` };
}

const on = async (key: string) => {
  const { q } = await import("../src/lib/db");
  await q.run("INSERT INTO switches (key, on_, updated_at) VALUES (?, 1, ?) ON CONFLICT (key) DO UPDATE SET on_ = 1", key, Date.now());
};

test("sign-up: first, last and public name come back as plain text", async () => {
  const { q } = await import("../src/lib/db");
  await on("open_signup");
  const { signup } = await import("../src/app/(auth)/actions");
  const f = form({ first_name: PAYLOAD, last_name: PAYLOAD, name: PAYLOAD, email: "plainsignup@example.org", handle: "plainsignup", password: "plain-text-test-pass-1", agree: "on" });
  await inRequest(new Map(), "203.0.113.121", () => signup(undefined as never, f));
  const row = await q.get<{ first_name: string; last_name: string; name: string }>("SELECT first_name, last_name, name FROM users WHERE email = 'plainsignup@example.org'");
  assert.ok(row, "the account was made");
  assert.deepEqual(row, { first_name: PLAIN, last_name: PLAIN, name: PLAIN });
});

test("a comment, a note and a reply template come back as plain text", async () => {
  const { q } = await import("../src/lib/db");
  const d = await desk();
  const { addComment } = await import("../src/lib/team");
  await addComment(d.id, { id: d.track }, PAYLOAD);
  assert.equal((await q.get<{ body: string }>("SELECT body FROM track_comments WHERE track_id = ?", d.track))?.body, PLAIN);

  const { addNote, saveReplyTemplate } = await import("../src/app/dashboard/actions/review");
  await inRequest(d.jar, IP, () => addNote(d.sender, null, form({ body: PAYLOAD })), { dropAfter: true });
  assert.equal((await q.get<{ detail: string }>("SELECT detail FROM events WHERE user_id = ? AND type = 'note'", d.id))?.detail, PLAIN);

  await inRequest(d.jar, IP, () => saveReplyTemplate(PAYLOAD), { dropAfter: true });
  const t = await q.get<{ reply_templates: string }>("SELECT reply_templates FROM users WHERE id = ?", d.id);
  assert.deepEqual(JSON.parse(t!.reply_templates), [PLAIN]);
});

test("a plan request's organisation and note come back as plain text", async () => {
  const { q } = await import("../src/lib/db");
  await on("plan_requests");
  const { offeredPlans } = await import("../src/lib/plan-store");
  const { REQUEST_KINDS } = await import("../src/lib/plan-requests");
  const top = (await offeredPlans()).sort((a, b) => b.price - a.price)[0];
  const d = await desk();
  const { requestPlan } = await import("../src/app/dashboard/actions/settings");
  await inRequest(d.jar, IP, () => requestPlan(form({ plan: top.id, kind: Object.keys(REQUEST_KINDS)[0], org: PAYLOAD, note: PAYLOAD })), { dropAfter: true });
  const row = await q.get<{ org: string; note: string }>("SELECT org, note FROM plan_requests WHERE user_id = ?", d.id);
  assert.deepEqual(row, { org: PLAIN, note: PLAIN });
});

test("a report's note reaches support as plain text", async () => {
  const { q } = await import("../src/lib/db");
  const d = await desk();
  const { reportTrack } = await import("../src/app/dashboard/actions/report");
  await inRequest(d.jar, IP, () => reportTrack(d.track, undefined, form({ reason: "abuse", note: PAYLOAD })), { dropAfter: true });
  const row = await q.get<{ message: string }>("SELECT message FROM contact_messages WHERE message LIKE ? ORDER BY id DESC LIMIT 1", `%@${d.handle}%`);
  assert.ok(row, "the report was filed");
  assert.ok(row.message.endsWith(`\n\n${PLAIN}`), row.message);

  await inRequest(d.jar, IP, () => reportTrack(d.track, undefined, form({ reason: "abuse", note: "n".repeat(2500) })), { dropAfter: true });
  const long = await q.get<{ message: string }>("SELECT message FROM contact_messages WHERE message LIKE ? ORDER BY id DESC LIMIT 1", `%@${d.handle}%`);
  assert.equal(long!.message.match(/n+$/)![0].length, 2000, "a long note is cut to 2000");
});

test("a callout's name and brief, and a share link's label, come back as plain text", async () => {
  const { q } = await import("../src/lib/db");
  await on("sharing");
  const d = await desk();
  const { createCallout, saveCalloutSettings } = await import("../src/lib/callout-save");
  const made = await inRequest(d.jar, IP, () => createCallout({ id: d.id, actor_id: d.id, handle: d.handle } as never, PAYLOAD, false), { dropAfter: true });
  const id = (made.answer as { id: number }).id;
  assert.equal((await q.get<{ name: string }>("SELECT name FROM collections WHERE id = ?", id))?.name, PLAIN);

  await inRequest(d.jar, IP, () =>
    saveCalloutSettings({ id: d.id, actor_id: d.id } as never, id, {
      name: PAYLOAD, closesOn: "", tzOffsetMinutes: 0, stopAt: null, wanted: PAYLOAD, bpmMin: null, bpmMax: null, vibe: PAYLOAD, genres: [], sharePrivately: false,
    }),
  { dropAfter: true });
  const c = await q.get<{ name: string; brief_wanted: string; brief_note: string }>("SELECT name, brief_wanted, brief_note FROM collections WHERE id = ?", id);
  assert.deepEqual(c, { name: PLAIN, brief_wanted: PLAIN, brief_note: PLAIN });

  const { createLink } = await import("../src/lib/share-links");
  await inRequest(d.jar, IP, () => createLink({ id: d.id, actor_id: d.id }, id, { permission: "listen" as never, days: null, requests: false, label: PAYLOAD }), { dropAfter: true });
  assert.equal((await q.get<{ label: string }>("SELECT label FROM collection_links WHERE collection_id = ?", id))?.label, PLAIN);
});
