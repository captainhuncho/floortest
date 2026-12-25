import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";
import { testDataDir } from "./test-db";
import { inRequest } from "./request-scope";
import { CONTACT_TOPICS } from "../src/lib/contact-topics";

// "Ask for a copy of your data" opens the contact form with its own topic chosen, so the request isn't filed as General.
process.env.DATA_DIR = testDataDir("ft-contact-topic-");
process.env.APP_SECRET ??= "test-secret-".padEnd(48, "x");
delete process.env.DATABASE_URL;
delete process.env.VERCEL_ENV;

// The form's bot check loads next/script, which needs the browser's React build; the placeholder for next/link stands in.
const stub = new URL("./stubs/next-link.mjs", import.meta.url).href;
registerHooks({ resolve: (specifier, context, next) => (specifier === "next/script" ? { url: stub, shortCircuit: true } : next(specifier, context)) });

type Node = { props?: Record<string, unknown> & { children?: unknown } } | Node[] | string | null | undefined;

/** The props the page gives the contact form: the one element that takes a bot check key. */
function formProps(node: Node): Record<string, unknown> | undefined {
  if (Array.isArray(node)) return node.map(formProps).find(Boolean);
  if (!node || typeof node !== "object" || !node.props) return undefined;
  return "botCheckKey" in node.props ? node.props : formProps(node.props.children as Node);
}

async function opened(params: Record<string, string | string[]>) {
  const { default: Contact } = await import("../src/app/contact/page");
  const { answer } = await inRequest(new Map(), "203.0.113.92", () => Contact({ searchParams: Promise.resolve(params) }));
  const props = formProps(answer as Node);
  assert.ok(props, "the page shows the form");
  return props;
}

test("the link for a copy of your data opens the form on Privacy request, with nothing written for the person", async () => {
  const { topic, message } = await opened({ topic: "data" });
  assert.equal(topic, "Privacy request");
  assert.ok((CONTACT_TOPICS as readonly unknown[]).includes(topic), "a topic the form offers");
  assert.equal(message, undefined);
});

test("Contact us on a receipt opens the form on A track I sent, with nothing written for the person", async () => {
  const { topic, message } = await opened({ topic: "track" });
  assert.equal(topic, "A track I sent");
  assert.ok((CONTACT_TOPICS as readonly unknown[]).includes(topic), "a topic the form offers");
  assert.equal(message, undefined);
});

test("the receipt's Contact us link is always the same plain address and doesn't say where it came from", async () => {
  const { ReceiptLinks } = await import("../src/app/receipt/[token]/ReceiptParts");
  const links = (ReceiptLinks as (...given: unknown[]) => { props: { children: { props: Record<string, unknown> }[] } })({ token: "a-private-token" }).props.children;
  assert.deepEqual({ href: links[0].props.href, rel: links[0].props.rel }, { href: "/contact?topic=track", rel: "noreferrer" });
  // Every receipt screen shows it: the receipt itself, and the closed and not-available screens through ShortScreen.
  const read = (f: string) => fs.readFileSync(`src/app/receipt/[token]/${f}`, "utf8");
  assert.match(read("page.tsx"), /<ReceiptLinks \/>/);
  assert.match(read("ReceiptParts.tsx"), /<ReceiptLinks \/>/);
  for (const f of ["ReceiptClosed.tsx", "not-found.tsx"]) assert.match(read(f), /<ShortScreen/, f);
});

test("any other topic in the address is ignored", async () => {
  for (const topic of ["Suspension appeal", "DATA", "", "<b>data</b>", "TRACK", "A track I sent", "constructor", ["data", "x"], ["track", "x"]]) assert.equal((await opened({ topic })).topic, undefined, String(topic));
});

test("the other links into the form keep their own topic", async () => {
  assert.equal((await opened({ appeal: "1", topic: "data" })).topic, "Suspension appeal");
  assert.equal((await opened({ locked: "1", topic: "data" })).topic, "Locked out of my account");
  assert.equal((await opened({ takedown: "1", topic: "track" })).topic, "Copyright claim");
  assert.equal((await opened({})).topic, undefined);
});
