import { test } from "node:test";
import assert from "node:assert/strict";
import { agreeTerms } from "./agree-terms";
import { stubBrowserParts } from "./browser-parts";
import { testDataDir } from "./test-db";
import { inRequest } from "./request-scope";

// Two limits a signed-in person can reach: the hourly checks behind playing an original on the Send page, and how far
// back a contact's messages can be paged.
process.env.DATA_DIR = testDataDir("ft-request-limits-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.S3_BUCKET;
delete process.env.RESEND_API_KEY;
delete process.env.VERCEL_ENV;
delete process.env.ADMIN_EMAILS;

stubBrowserParts();

const IP = "203.0.113.97";
const T = Date.now();
const HOUR = 3_600_000;

async function person(name: string) {
  const { q } = await import("../src/lib/db");
  const id = Number((await q.get<{ id: number }>(
    "INSERT INTO users (email, password_hash, name, handle, plan, kind, tz, created_at, email_verified_at, totp_enabled_at) VALUES (?, 'h', ?, ?, 'pro', 'dj', 'UTC', ?, ?, ?) RETURNING id",
    `${name}@limits.test`, name, `limits${name}`, T, T, T,
  ))!.id);
  await agreeTerms(id);
  const jar = new Map<string, string>();
  const { createSession } = await import("../src/lib/auth");
  await inRequest(jar, IP, () => createSession(id));
  return { id, jar };
}

/** A track on `desk` from `email`, with a receipt that opens. */
async function received(desk: number, email: string) {
  const { q } = await import("../src/lib/db");
  const { sealReceiptToken } = await import("../src/lib/receipt-token");
  const sender = Number((await q.get<{ id: number }>("INSERT INTO senders (user_id, email, name, created_at) VALUES (?, ?, 'Sam', ?) RETURNING id", desk, email, T))!.id);
  const token = `tok-limits-${sender}`;
  const track = Number((await q.get<{ id: number }>(
    "INSERT INTO tracks (user_id, sender_id, token, title, artist, original_name, mime, size, created_at, file_key) VALUES (?, ?, ?, 'T', 'A', 't.wav', 'audio/wav', 1, ?, 'audio/limits.wav') RETURNING id",
    desk, sender, token, T + 1,
  ))!.id);
  await q.run("UPDATE tracks SET token_sealed = ? WHERE id = ?", sealReceiptToken(token, track), track);
  return { sender, href: `/receipt/${token}` };
}

test("playing an original is checked at most 600 times an hour for each person", async () => {
  const { q } = await import("../src/lib/db");
  const { canPreviewOriginal } = await import("../src/app/dashboard/actions/desk");
  const { currentSessionHash } = await import("../src/lib/auth");
  const { hashToken } = await import("../src/lib/token-hash");
  await q.run("INSERT INTO switches (key, on_, updated_at) VALUES ('send_music', 1, ?) ON CONFLICT (key) DO UPDATE SET on_ = 1", T);
  const [me, desk] = [await person("mel"), await person("dee")];
  const { href } = await received(desk.id, "mel@limits.test");
  const check = async () =>
    (await inRequest(me.jar, IP, async () => canPreviewOriginal(hashToken(`sent-original:${await currentSessionHash()}`), href), { dropAfter: true })).answer;

  await q.run("INSERT INTO rate_events (bucket, key, created_at) SELECT 'sent_original_preview', ?, ?::bigint FROM generate_series(1, 599)", String(me.id), Date.now());
  assert.equal(await check(), true, "the 600th");
  assert.equal(await check(), false, "one more");
  await q.run("UPDATE rate_events SET created_at = created_at - ?::bigint WHERE bucket = 'sent_original_preview'", HOUR + 1000);
  assert.equal(await check(), true, "an hour later");
});

test("a page of messages past the last one allowed is not found", async () => {
  const { MAX_MESSAGE_PAGE } = await import("../src/lib/contact");
  const { default: Page } = await import("../src/app/dashboard/contacts/[id]/page");
  const desk = await person("pat");
  const { sender } = await received(desk.id, "sam@send.test");
  const open = (page: string) =>
    inRequest(desk.jar, IP, () => Page({ params: Promise.resolve({ id: String(sender) }), searchParams: Promise.resolve({ page }) } as never) as Promise<unknown>, { dropAfter: true });
  assert.ok((await open(String(MAX_MESSAGE_PAGE))).answer, "the last page allowed answers");
  for (const page of [String(MAX_MESSAGE_PAGE + 1), "-1", "1.5", "two"])
    await assert.rejects(open(page), (e: { digest?: string }) => e.digest === "NEXT_HTTP_ERROR_FALLBACK;404", `page ${page}`);
});
