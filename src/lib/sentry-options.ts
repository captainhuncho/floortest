import { withStaticSpan } from "@sentry/nextjs";
import { redactUrl } from "./redact-url";

/* eslint-disable @typescript-eslint/no-explicit-any -- Sentry's event shapes differ between browser and server SDKs. */
const scrubEvent = <E,>(event: E): E => {
  const e = event as any;
  if (e.request?.url) e.request.url = redactUrl(e.request.url);
  if (e.request) delete e.request.query_string;
  for (const k of Object.keys(e.request?.headers ?? {})) {
    if (/^referer$/i.test(k)) e.request.headers[k] = redactUrl(e.request.headers[k]);
    // The proxy's read mark (src/lib/read-marker.ts) is a fixed value per secret: never sent anywhere.
    if (/^x-ft-read$/i.test(k)) delete e.request.headers[k];
  }
  if (typeof e.transaction === "string") e.transaction = redactUrl(e.transaction);
  for (const b of e.breadcrumbs ?? []) {
    if (typeof b.message === "string") b.message = redactUrl(b.message);
    for (const k of ["url", "to", "from"]) if (typeof b.data?.[k] === "string") b.data[k] = redactUrl(b.data[k]);
  }
  for (const sp of e.spans ?? []) scrubSpan(sp);
  return event;
};
/** Span fields that hold an address: private links lose their key, and any query string is dropped (it can carry codes). */
const URL_FIELDS = ["url", "http.url", "url.full", "url.path", "http.target", "http.route", "next.route"];
const QUERY_FIELDS = ["url.query", "http.query", "query_string"];
const withoutQuery = (s: string) => redactUrl(s).replace(/\?[^#\s"')]*/, (q) => (q === "?[signed]" ? q : "?[query]"));
// A span's fields are `data` in the classic format and `attributes` in the streamed one: both are scrubbed, so a
// change of format in the SDK can't let a private link through again.
const scrubFields = (fields: Record<string, any> | undefined) => {
  if (!fields) return;
  for (const k of Object.keys(fields)) {
    // Request and response headers (cookies, sign-in, the proxy's read mark) never leave in a span.
    if (/^http\.(request|response)\.header\./i.test(k) || /x[-_]ft[-_]read/i.test(k) || QUERY_FIELDS.includes(k)) delete fields[k];
    else if (URL_FIELDS.includes(k) && typeof fields[k] === "string") fields[k] = withoutQuery(fields[k]);
    else if (typeof fields[k] === "string") fields[k] = redactUrl(fields[k]);
  }
};
const scrubSpan = <S,>(span: S): S => {
  const sp = span as any;
  for (const k of ["description", "name"]) if (typeof sp[k] === "string") sp[k] = redactUrl(sp[k]);
  scrubFields(sp.data);
  scrubFields(sp.attributes);
  return span;
};
/* eslint-enable @typescript-eslint/no-explicit-any */

/**
 * Sentry settings shared by browser, server and edge. Crash reports plus performance tracing
 * (how long pages, API routes and database calls take). No session replay and no personal data
 * (IPs, cookies, request bodies are left out). Private links (receipts, resets, invites) reach Sentry with their key
 * replaced by [token].
 * Off when NEXT_PUBLIC_SENTRY_DSN is unset (local development).
 */
export const sentryOptions = {
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
  enabled: !!process.env.NEXT_PUBLIC_SENTRY_DSN,
  environment: process.env.NEXT_PUBLIC_VERCEL_ENV ?? process.env.VERCEL_ENV ?? "development",
  sendDefaultPii: false,
  // Trace every request on staging; a fifth of live traffic, to stay well inside Sentry's free quota.
  beforeSend: scrubEvent,
  // Classic (transaction) tracing, so every trace passes through scrubEvent as a whole before it is sent. The SDK's
  // default, streamed spans, skips beforeSendTransaction.
  traceLifecycle: "static" as const,
  beforeSendTransaction: scrubEvent,
  beforeSendSpan: withStaticSpan(scrubSpan),
  tracesSampleRate: (process.env.NEXT_PUBLIC_VERCEL_ENV ?? process.env.VERCEL_ENV) === "production" ? 0.2 : 1,
};

/**
 * The trace's summary (sent with every trace, and in the tracing header our own pages send to our own API) carries
 * the page's name: a private link loses its key there too. Call right after Sentry.init, on the server and in the browser.
 */
export function scrubTraceContext(client: { on(hook: "createDsc", cb: (dsc: { transaction?: string }) => void): unknown } | undefined) {
  client?.on("createDsc", (dsc) => {
    if (typeof dsc.transaction === "string") dsc.transaction = redactUrl(dsc.transaction);
  });
}
