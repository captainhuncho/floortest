import { test } from "node:test";
import assert from "node:assert/strict";
import * as Sentry from "@sentry/nextjs";
import { scrubTraceContext, sentryOptions } from "../src/lib/sentry-options";

// Trace data goes through the real SDK here, end to end to the transport, with the site's own Sentry settings: what
// would leave for Sentry must carry no private-link key, query string or header (Safety, 13 Dec).
const sent: string[] = [];
const decode = (b: string | Uint8Array) => (typeof b === "string" ? b : new TextDecoder().decode(b));

const PRIVATE = [
  "/receipt/r-secret", "/reset/p-secret", "/invite/i-secret", "/join/j-secret", "/confirm-email/c-secret",
  "/verify-email/v-secret", "/c/k-secret", "/sent/s-secret", "/unsubscribe/u-secret", "/api/listen/a/l-secret",
  "/api/stems/t-secret", "/api/offline/file/o-secret",
];

test("traces from the real SDK leave scrubbed: names, descriptions, attributes and data", async () => {
  const client = Sentry.init({
    ...sentryOptions,
    dsn: "https://public@o0.ingest.sentry.io/0",
    enabled: true,
    tracesSampleRate: 1,
    transport: () => Sentry.createTransport({ recordDroppedEvent: () => {} }, async (req) => {
      sent.push(decode(req.body));
      return { statusCode: 200 };
    }),
  });
  scrubTraceContext(client);
  for (const path of PRIVATE) {
    Sentry.startSpan({ name: `GET ${path}`, op: "http.server", forceTransaction: true, attributes: { "url.full": `https://floortest.app${path}?code=q-secret`, "http.target": `${path}?sig=g-secret` } }, () => {
      Sentry.startSpan({
        name: `GET https://floortest.app${path}`,
        op: "http.client",
        attributes: {
          "url.full": `https://floortest.app${path}?token=x-secret`,
          "url.query": "token=y-secret",
          "http.request.header.cookie": "session=z-secret",
          "http.request.header.authorization": "Bearer a-secret",
          "http.response.header.set_cookie": "s=b-secret",
          "http.method": "GET",
        },
      }, () => {});
    });
  }
  Sentry.startSpan({ name: "GET audio", forceTransaction: true, attributes: { "url.full": "https://x.r2.cloudflarestorage.com/a.wav?X-Amz-Signature=sig-secret" } }, () => {});
  await Sentry.flush(2000);
  const all = sent.join("\n");
  assert.ok(sent.length > 0, "the traces were sent");
  assert.match(all, /"type":"transaction"/, "classic traces, so the event scrub runs on each one");
  assert.ok(!/secret/.test(all), all.match(/.{0,80}secret.{0,40}/g)?.join("\n") ?? "");
  assert.match(all, /\/receipt\/\[token\]/);
  assert.match(all, /\?\[query\]/);
  assert.match(all, /\?\[signed\]/);
  assert.match(all, /"http\.method":"GET"/, "ordinary fields stay");
});

test("both places Sentry starts (server and browser) use these settings and the trace-summary scrub", async () => {
  const fs = await import("node:fs");
  const server = fs.readFileSync(new URL("../src/instrumentation.ts", import.meta.url), "utf8");
  const browser = fs.readFileSync(new URL("../src/instrumentation-client.ts", import.meta.url), "utf8");
  assert.match(server, /scrubTraceContext\(Sentry\.init\(sentryOptions\)\)/);
  assert.match(browser, /const client = Sentry\.init\(\{\n\s*\.\.\.sentryOptions,/);
  assert.match(browser, /scrubTraceContext\(client\);/);
  assert.ok(!/traceLifecycle|beforeSend/.test(browser.replace(/sentryOptions/g, "")), "the browser overrides none of them");
});

test("no personal data by default, and every send hook is one that runs in this tracing mode", () => {
  assert.equal(sentryOptions.sendDefaultPii, false);
  assert.equal(sentryOptions.traceLifecycle, "static");
  for (const hook of ["beforeSend", "beforeSendTransaction", "beforeSendSpan"] as const) assert.equal(typeof sentryOptions[hook], "function", hook);
});
