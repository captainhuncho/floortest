import { test } from "node:test";
import assert from "node:assert/strict";
import * as Sentry from "@sentry/nextjs";
import { scrubTraceContext, sentryOptions } from "../src/lib/sentry-options";

// Trace data goes through the real SDK here, end to end to the transport, with the site's own Sentry settings: what
// would leave for Sentry must carry no private-link key, query string or header (Safety, 13 Dec).
const sent: string[] = [];
const decode = (b: string | Uint8Array) => (typeof b === "string" ? b : new TextDecoder().decode(b));

// The stack trace's code lines are this test's own source (which spells out the values); everything else must be clean.
const withoutSource = (s: string) => s.replace(/"(pre_context|post_context)":\[[^\]]*\]/g, "").replace(/"context_line":"(?:[^"\\]|\\.)*"/g, "");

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
    // A release turns on release-health sessions, as it is in production (Vercel's commit) and in CI.
    release: "test-release",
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

test("an error and a trace from a request with a cookie, an IP, a body and an invite code carry none of them", async () => {
  sent.length = 0;
  Sentry.withIsolationScope((scope) => {
    scope.setSDKProcessingMetadata({
      normalizedRequest: {
        url: "https://floortest.app/signup?invite=INV-secret&t=t-secret",
        method: "POST",
        query_string: "invite=INV-secret",
        headers: { cookie: "ft_receipt=ck-secret", "x-forwarded-for": "203.0.113.77", "user-agent": "UA-ok", referer: "https://floortest.app/join/ref-secret?code=rc-secret" },
        cookies: { ft_receipt: "ck-secret" },
        data: JSON.stringify({ email: "person-secret@example.com", note: "body-secret" }),
      },
      ipAddress: "203.0.113.77",
    });
    scope.setUser({ id: 7, email: "user-secret@example.com", ip_address: "203.0.113.77" });
    Sentry.startSession();
    Sentry.startSpan({ name: "POST /signup?invite=span-secret&code=c2-secret", op: "http.server", forceTransaction: true }, () => {
      Sentry.captureException(new Error("could not open https://floortest.app/signup?invite=err-secret"));
    });
  });
  await Sentry.flush(2000);
  const all = withoutSource(sent.join("\n"));
  Sentry.endSession();
  await Sentry.flush(2000);
  const all2 = withoutSource(sent.join("\n"));
  assert.match(all2, /"type":"session"/, "a session was sent, so its scrub is tested");
  assert.ok(!/203\.0\.113\.77|user-secret/.test(all2), all2.match(/.{0,80}(203\.0\.113\.77|user-secret).{0,30}/g)?.join("\n") ?? "");
  assert.match(all, /"type":"event"/, "the error was sent");
  assert.match(all, /"type":"transaction"/, "the trace was sent");
  for (const bad of [/secret/, /203\.0\.113\.77/, /ft_receipt/]) assert.ok(!bad.test(all), `${bad}: ${all.match(new RegExp(`.{0,60}${bad.source}.{0,30}`, "g"))?.join("\n") ?? ""}`);
  assert.match(all, /signup\?\[query\]/);
  assert.match(all, /"id":7/, "the account id may stay");
});

test("the server sends no tracing headers to other services", () => {
  assert.deepEqual(sentryOptions.tracePropagationTargets, []);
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

test("the SDK collects nothing about the person or the request, and every send hook runs in this tracing mode", () => {
  const dc = sentryOptions.dataCollection;
  assert.deepEqual([dc.userInfo, dc.cookies, dc.httpHeaders, dc.urlQueryParams, dc.databaseQueryData, dc.queues, dc.stackFrameVariables], [false, false, false, false, false, false, false]);
  assert.deepEqual(dc.httpBodies, []);
  assert.equal(sentryOptions.traceLifecycle, "static");
  for (const hook of ["beforeSend", "beforeSendTransaction", "beforeSendSpan"] as const) assert.equal(typeof sentryOptions[hook], "function", hook);
});
