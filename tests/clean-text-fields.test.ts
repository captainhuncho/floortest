import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { testDataDir } from "./test-db";
import { inRequest, type Jar } from "./request-scope";

// Text people type is saved as plain text.
process.env.DATA_DIR = testDataDir("ft-clean-text-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.RESEND_API_KEY;
delete process.env.VERCEL_ENV;

/** The cookie a sender gets after confirming their email with a code (lib/sender-code.ts). */
function confirmedCookie(email: string) {
  const body = `${Buffer.from(email).toString("base64url")}.${Date.now() + 86_400_000}`;
  const mac = crypto.createHmac("sha256", process.env.APP_SECRET!).update(`confirmed:${body}`).digest("base64url");
  return `${body}.${mac}`;
}

test("the shared cleaner drops control and format characters, keeps line breaks only where asked", async () => {
  const { cleanText, cleanLines, metaJson } = await import("../src/lib/clean-text");
  assert.equal(cleanText("A\u0000B\u0001C\u202ED\u200BE", 200), "ABCDE");
  assert.equal(cleanText(["x"], 200), "", "only strings");
  // Joiners stay, so emoji sequences and Persian, Arabic and Indic words survive.
  const family = "\u{1F468}\u200D\u{1F469}\u200D\u{1F467}";
  const word = "\u06A9\u062A\u0627\u0628\u200C\u0647\u0627";
  assert.equal(cleanText(`${family} ${word}`, 200), `${family} ${word}`);
  assert.equal(cleanText(`a\u202Eb\u0000c\u200Bd\u2060e\uFEFFf`, 200), "abcdef");
  assert.equal(cleanLines("one\u0000\r\ntwo\rthree", 200), "one\ntwo\nthree");
  assert.equal(metaJson({ a: "x\u0000y", b: ["\u0000"] }), '{"a":"xy","b":[""]}');
});

test("a send's text fields are stored as plain text", async () => {
  const { q, now } = await import("../src/lib/db");
  const { agreeTerms } = await import("./agree-terms");
  const receiver = (await q.get<{ id: number }>(
    "INSERT INTO users (email, password_hash, name, handle, plan, kind, tz, created_at, email_verified_at) VALUES ('ct-receiver@example.test', 'h', 'Receiver', 'ctreceiver', 'free', 'dj', 'UTC', ?, ?) RETURNING id",
    now(),
    now(),
  ))!.id;
  await agreeTerms(receiver);
  const { POST } = await import("../src/app/api/submit/[handle]/route");
  const send = async (email: string, ip: string, fields: object) => {
    const jar: Jar = new Map([["ft_sender", confirmedCookie(email)]]);
    const body = {
      name: "Sender",
      email,
      title: "T",
      artist: "A",
      genre: "House",
      fileName: "t.wav",
      size: 1000,
      release_status: "unsigned",
      mix_status: "mastered",
      ai_use: "none",
      sender_instagram: "@sender",
      terms_tick: true,
      ...fields,
    };
    const call = (extra: object) =>
      inRequest(jar, ip, () =>
        POST(new Request("http://localhost/api/submit/ctreceiver", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...body, ...extra }) }), {
          params: Promise.resolve({ handle: "ctreceiver" }),
        } as never),
      ).then((o) => o.answer as Response);
    const first = await call({});
    if (first.status !== 409) return first;
    // The Terms tick needs the hash of the text shown.
    const { termsHash } = (await first.json()) as { termsHash: string };
    return call({ terms_hash: termsHash });
  };
  const bad = await send("ct-one@example.test", "203.0.113.71", {
    title: "Ti\u0000tle",
    artist: "Ar\u0000tist",
    message: "line\u0000 one\nline two",
    fileName: "fi\u0000le.wav",
    genre: "Ho\u0000use",
  });
  assert.equal(bad.status, 200, JSON.stringify(await bad.clone().json()));
  const row = await q.get<{ meta: string }>("SELECT meta FROM uploads WHERE receiver_id = ? ORDER BY created_at DESC LIMIT 1", receiver);
  assert.ok(row && !row.meta.includes("\\u0000"), "no NUL stored");
  const meta = JSON.parse(row!.meta) as { title: string; artist: string; message: string; originalName: string; genre: string };
  assert.deepEqual([meta.title, meta.artist, meta.message, meta.originalName, meta.genre], ["Title", "Artist", "line one\nline two", "file.wav", "House"]);
  const next = await send("ct-two@example.test", "203.0.113.72", {});
  assert.equal(next.status, 200, JSON.stringify(await next.clone().json()));
});

test("the button in a new-track email is the Listen link", async () => {
  const { parseBody } = await import("../src/lib/email-html");
  const { APP_URL } = await import("../src/lib/mail");
  const host = new URL(APP_URL).host;
  const buttons = (body: string) => parseBody(body).blocks.filter((b) => b.kind === "button");
  assert.equal(buttons(`Open: ${APP_URL}.evil.example/x`).length, 0);
  assert.equal(buttons(`Open: http://${host}@evil.example/x`).length, 0);
  assert.equal(buttons(`Open: ${APP_URL.replace("//", "//user@")}/x`).length, 0);
  assert.deepEqual(buttons(`Open: ${APP_URL}/dashboard`).map((b) => b.url), [`${APP_URL}/dashboard`]);

  const { newTracksMail } = await import("../src/lib/notify");
  const mail = newTracksMail({ id: 1, email: "r@example.test" }, [
    { id: 7, title: "T www.evil.com", artist: "A", sender: "S https://evil.com", collection: null, message: `Listen: ${APP_URL}.evil.com/login\nsee evil.com` },
  ]);
  assert.ok(!/evil\.com/.test(mail.body), "no sender address survives");
  assert.deepEqual(buttons(mail.body).map((b) => b.url), [`${APP_URL}/dashboard?view=queue&s=all&t=7`], "the one button is the real Listen link");
});
