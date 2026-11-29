import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { testDataDir } from "./test-db";

// Board #212 (Safety, 29 Nov): the one-click unsubscribe link is a private link. The stored copy (read on Settings →
// Notifications and in the app) shows it HIDDEN; the email that goes out still carries the working link, because
// sending reads the sealed payload, never the stored body.
process.env.DATA_DIR = testDataDir("ft-mail-unsub-hidden-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.RESEND_API_KEY;
delete process.env.VERCEL_ENV;

test("an optional email stores its unsubscribe link HIDDEN and sends it working", async () => {
  const received: { to: string; body: string }[] = [];
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => { received.push(JSON.parse(raw)); res.end("ok"); });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  process.env.MAIL_SINK_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  try {
    const { q, now } = await import("../src/lib/db");
    const { queueMail, deliver, HIDDEN } = await import("../src/lib/mail");
    const { unsubToken } = await import("../src/lib/unsubscribe");
    const userId = Number((await q.get<{ id: number }>("INSERT INTO users (email, password_hash, name, handle, plan, tz, created_at, email_verified_at) VALUES ('unsub@example.test', 'h', 'Ada', 'unsubuser', 'free', 'UTC', ?, ?) RETURNING id", now(), now()))!.id);
    const token = unsubToken(userId, "alerts", "unsub@example.test");
    const id = await queueMail({ userId, audience: "receiver", to: "unsub@example.test", subject: "Reminder", body: "Two tracks wait.", unsubscribe: "alerts" });

    const stored = (await q.get<{ body: string }>("SELECT body FROM outbox WHERE id = ?", id))!.body;
    assert.ok(!stored.includes(token), "stored copy has no live token");
    assert.ok(stored.includes(`/unsubscribe/${HIDDEN}`), stored);

    await deliver(id);
    const sent = received.find((m) => m.to === "unsub@example.test");
    assert.ok(sent, "the email went out");
    assert.ok(sent.body.includes(`/unsubscribe/${token}`), "the sent email carries the working link");
  } finally {
    server.close();
  }
});
