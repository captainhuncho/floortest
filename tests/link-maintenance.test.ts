import { test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { testDataDir } from "./test-db";
import { inRequest } from "./request-scope";

// "Pause all uploads" shows on a receiver's link before anyone picks a file, not only once they press Send.
process.env.DATA_DIR = testDataDir("ft-link-maintenance-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.VERCEL_ENV;

// The form's bot check loads next/script, which needs the browser's React build; the placeholder for next/link stands in.
const stub = new URL("./stubs/next-link.mjs", import.meta.url).href;
registerHooks({ resolve: (specifier, context, next) => (specifier === "next/script" ? { url: stub, shortCircuit: true } : next(specifier, context)) });

const NOTICE = "FloorTest is paused for maintenance.";

/** The page's own words, and the names of every prop its pieces take (the send form is the one given `receiverFirstName`). */
function read(node: unknown, out = { text: "", props: new Set<string>() }) {
  if (typeof node === "string") out.text += node;
  else if (Array.isArray(node)) node.forEach((n) => read(n, out));
  else if (node && typeof node === "object" && "props" in node) {
    const props = node.props as Record<string, unknown>;
    Object.keys(props).forEach((k) => out.props.add(k));
    read(props.children, out);
  }
  return out;
}

async function link(handle: string) {
  const { default: Page } = await import("../src/app/[handle]/page");
  const { answer } = await inRequest(new Map(), "203.0.113.93", () => Page({ params: Promise.resolve({ handle }) }));
  assert.ok(answer, "the page answers");
  const { text, props } = read(answer);
  return { text, form: props.has("receiverFirstName"), reopen: props.has("receiverName") && !props.has("receiverFirstName") };
}

async function receiver(handle: string) {
  const { q, now } = await import("../src/lib/db");
  return (await q.get<{ id: number }>("INSERT INTO users (email, password_hash, name, handle, plan, tz, created_at, email_verified_at) VALUES (?,'h','Max',?,'pro','UTC',?,?) RETURNING id", `${handle}@x.io`, handle, now(), now()))!.id;
}

test("with uploads paused the link says so in place of the send form, and the form comes back after", async () => {
  const { setSwitch } = await import("../src/lib/switches");
  const uid = await receiver("maintdj");
  const before = await link("maintdj");
  assert.deepEqual([before.form, before.text.includes(NOTICE)], [true, false]);

  await setSwitch("uploads_paused", true, uid);
  const during = await link("maintdj");
  assert.deepEqual([during.form, during.text.includes(NOTICE)], [false, true]);
  assert.match(during.text, /You can't send a track right now\. Try again in a little while\./);
  assert.equal(during.reopen, false, "no reopen email is offered: that is for the receiver's own pause");

  await setSwitch("uploads_paused", false, uid);
  const after = await link("maintdj");
  assert.deepEqual([after.form, after.text.includes(NOTICE)], [true, false]);
});

test("a link its receiver paused keeps its own reason and the reopen email while uploads are paused", async () => {
  const { q } = await import("../src/lib/db");
  const { setSwitch } = await import("../src/lib/switches");
  const uid = await receiver("breakdj");
  await q.run("UPDATE users SET paused_at = 1 WHERE id = ?", uid);
  await setSwitch("uploads_paused", true, uid);
  const { text, form, reopen } = await link("breakdj");
  await setSwitch("uploads_paused", false, uid);
  assert.match(text, /Max is taking a break from submissions/);
  assert.deepEqual([form, reopen, text.includes(NOTICE)], [false, true, false]);
});
