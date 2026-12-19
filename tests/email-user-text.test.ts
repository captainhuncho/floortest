import { test } from "node:test";
import assert from "node:assert/strict";
import { testDataDir } from "./test-db";
import { inRequest } from "./request-scope";

// What people type shows as plain text in our emails, with a one-line subject.
process.env.DATA_DIR = testDataDir("ft-email-user-text-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.RESEND_API_KEY;
delete process.env.VERCEL_ENV;

test("a sender's message shows as one quote", async () => {
  const { newTracksMail } = await import("../src/lib/notify");
  const { parseBody, emailHtml } = await import("../src/lib/email-html");
  const message = "• Free gift\nAB12CD34\n\nOpen: see evil.com now";
  const mail = newTracksMail({ id: 1, email: "r@example.test" }, [{ id: 9, title: "T", artist: "A", sender: "S", collection: null, message }]);
  const { blocks } = parseBody(mail.body);
  const quote = blocks.filter((b) => b.kind === "quote");
  assert.equal(quote.length, 1);
  assert.deepEqual(quote[0].lines, ["• Free gift", "AB12CD34", "", "Open: see link removed now"]);
  assert.deepEqual(blocks.filter((b) => b.kind === "list" || b.kind === "code").length, 0);
  assert.equal(blocks.filter((b) => b.kind === "button").length, 1, "only our Listen button");
  const html = emailHtml(mail.subject, mail.body, { optional: true, reserved: false });
  assert.ok(!/evil\.com/.test(html));
  assert.ok(html.includes("&bull;") || html.includes("• Free gift"), "the bullet shows as text");
});

test("a subject built from a name is one line", async () => {
  const { q } = await import("../src/lib/db");
  const { queueMail } = await import("../src/lib/mail");
  const id = await queueMail({ userId: null, to: "x@example.test", subject: "New track: A\r\nBcc: someone@example.test\u202E", body: "Hi" });
  const row = await q.get<{ subject: string }>("SELECT subject FROM outbox WHERE id = ?", id);
  assert.equal(row?.subject, "New track: A Bcc: someone@example.test");
});

test("the contact form's email: plain fields, a listed topic, the message quoted", async () => {
  const { q } = await import("../src/lib/db");
  process.env.SUPPORT_EMAIL = "support@example.test";
  const { sendContact } = await import("../src/app/contact/actions");
  const form = new FormData();
  form.set("name", "Ev\u202Ee\u0000 see evil.com");
  form.set("email", "eve@example.test");
  form.set("topic", "Urgent] Reset: evil.com");
  form.set("message", "Login: https://evil.com/reset\n• Free gift\nAB12CD34");
  const r = (await inRequest(new Map(), "203.0.113.91", () => sendContact(undefined, form))).answer as { ok?: boolean; error?: string };
  assert.ok(r?.ok, JSON.stringify(r));
  const row = await q.get<{ subject: string; body: string }>("SELECT subject, body FROM outbox WHERE subject LIKE '[%' ORDER BY id DESC LIMIT 1");
  assert.ok(row);
  assert.equal(row.subject, "[General] Eve see link removed");
  assert.ok(!/evil\.com/.test(row.body), row.body);
  assert.ok(row.body.includes("> Login: link removed\n> • Free gift\n> AB12CD34"), row.body);
});

test("a reply reaches the sender as one quote, its addresses as text", async () => {
  const { parseBody, quoted, emailHtml } = await import("../src/lib/email-html");
  const body = `${quoted("See https://music.example.com/x\n• one\nAB12CD34")}\n\n— Ada`;
  const { blocks } = parseBody(body);
  assert.equal(blocks[0].kind, "quote");
  assert.deepEqual(blocks[0].lines, ["See https://music.example.com/x", "• one", "AB12CD34"]);
  assert.equal(blocks.filter((b) => b.kind === "list" || b.kind === "code" || b.kind === "button").length, 0);
  assert.doesNotMatch(emailHtml("Reply", body, { optional: false, reserved: false }), /href="[^"]*music\.example\.com/);
});
