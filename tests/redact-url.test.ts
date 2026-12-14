import { test } from "node:test";
import assert from "node:assert/strict";
import { redactUrl } from "../src/lib/redact-url";
import { sentryOptions } from "../src/lib/sentry-options";

test("private links reach monitoring without their key", () => {
  assert.equal(redactUrl("https://floortest.app/receipt/AbC_12-x"), "https://floortest.app/receipt/[token]");
  assert.equal(redactUrl("/reset/tok123?x=1"), "/reset/[token]?x=1");
  assert.equal(redactUrl("/newsletter/unsubscribe/n-tok"), "/newsletter/unsubscribe/[token]");
  assert.equal(redactUrl("/sent/reopen/r-tok"), "/sent/reopen/[token]", "the reopen confirm link too");
  assert.equal(redactUrl("/api/offline/file/f.tok/next"), "/api/offline/file/[token]/next");
  assert.equal(redactUrl("GET /api/c/inv-tok/tracks"), "GET /api/c/[token]/tracks");
  assert.equal(redactUrl("/receipt/[token]"), "/receipt/[token]", "already a route pattern");
  assert.equal(redactUrl("https://x.r2.cloudflarestorage.com/a.wav?X-Amz-Signature=abc&X-Amz-Expires=3600"), "https://x.r2.cloudflarestorage.com/a.wav?[signed]");
  assert.equal(redactUrl("/dashboard/review/12?tab=notes"), "/dashboard/review/12?tab=notes", "ordinary pages are left alone");
  assert.equal(redactUrl("/collections/c-mix"), "/collections/c-mix");
});

test("Sentry events, transactions and spans are scrubbed before sending", () => {
  const event = {
    request: { url: "https://floortest.app/join/inv-secret", query_string: "a=1", headers: { Referer: "https://floortest.app/reset/r-secret" } },
    transaction: "/sent/send-secret",
    breadcrumbs: [{ message: "GET /api/stems/stem-secret", data: { url: "/c/coll-secret", to: "/verify-email/v-secret" } }],
    spans: [{ description: "GET /api/pulse/receipt/p-secret", data: { "http.url": "/unsubscribe/u-secret" } }],
  };
  const out = JSON.stringify((sentryOptions.beforeSend as (e: unknown) => unknown)(event));
  assert.ok(!/secret/.test(out), out);
  const span = (sentryOptions.beforeSendSpan as unknown as (s: unknown) => { description: string })({ description: "GET /confirm-email/c-secret", data: {} });
  assert.equal(span.description, "GET /confirm-email/[token]");
});

test("tracing keeps the classic format, so whole traces pass through the event scrub", () => {
  assert.equal(sentryOptions.traceLifecycle, "static");
  assert.equal(typeof sentryOptions.beforeSendTransaction, "function");
});

test("a span with a private link, a query or headers comes out scrubbed, in either span format", () => {
  const scrub = sentryOptions.beforeSendSpan as unknown as (s: unknown) => Record<string, unknown>;
  const fields = () => ({
    "url.full": "https://floortest.app/reset/r-secret?code=c-secret",
    "http.target": "/api/c/inv-secret/tracks?sig=s-secret",
    "url.query": "code=q-secret",
    "http.request.header.cookie": "session=k-secret",
    "http.request.header.authorization": "Bearer b-secret",
    "http.response.header.set_cookie": "x=y-secret",
    "http.method": "GET",
  });
  const classic = scrub({ description: "GET /receipt/d-secret", data: fields() });
  const streamed = scrub({ name: "GET /join/n-secret", attributes: fields() });
  for (const out of [classic, streamed]) {
    const text = JSON.stringify(out);
    assert.ok(!/secret/.test(text), text);
    assert.match(text, /"GET"/, "ordinary fields stay");
  }
  assert.equal((classic.data as Record<string, string>)["url.full"], "https://floortest.app/reset/[token]?[query]");
  assert.equal((streamed.attributes as Record<string, string>)["http.target"], "/api/c/[token]/tracks?[query]");
  const signed = scrub({ data: { "url.full": "https://x.r2.cloudflarestorage.com/a.wav?X-Amz-Signature=abc" } });
  assert.equal((signed.data as Record<string, string>)["url.full"], "https://x.r2.cloudflarestorage.com/a.wav?[signed]");
});

test("codes in a query never reach monitoring; database placeholders stay", async () => {
  const { scrubText } = await import("../src/lib/sentry-options");
  assert.equal(scrubText("https://floortest.app/signup?invite=ABC&x=1"), "https://floortest.app/signup?[query]");
  assert.equal(scrubText("GET /auth/callback?code=c1&state=s1"), "GET /auth/callback?[query]");
  assert.equal(scrubText("/dashboard?t=tok)"), "/dashboard?[query]", "a query cut by a bracket or quote still goes");
  assert.equal(scrubText("/x#access_token=a1 done"), "/x done");
  assert.equal(scrubText("select id from users where email = ? and id = ?"), "select id from users where email = ? and id = ?");
  assert.equal(scrubText("https://x.r2.cloudflarestorage.com/a.wav?X-Amz-Signature=s"), "https://x.r2.cloudflarestorage.com/a.wav?[signed]");
  const scrub = sentryOptions.beforeSendSpan as unknown as (s: unknown) => Record<string, unknown>;
  const out = scrub({ data: { "url.fragment": "f1", list: ["/receipt/arr-secret?invite=q1"] } });
  assert.deepEqual(out.data, { list: ["/receipt/[token]?[query]"] });
});

test("strings nested inside tags, extra and breadcrumb data are scrubbed too", () => {
  const event = {
    tags: { where: { page: "/receipt/tag-secret" } },
    extra: { attempt: [{ url: "/signup?invite=extra-secret" }] },
    breadcrumbs: [{ category: "console", data: { arguments: ["failed", { href: "/join/crumb-secret?code=c" }] } }],
  };
  const out = JSON.stringify((sentryOptions.beforeSend as (e: unknown) => unknown)(event));
  assert.ok(!/secret/.test(out), out);
  assert.match(out, /\/receipt\/\[token\]/);
});
