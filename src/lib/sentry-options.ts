import { withStaticSpan } from "@sentry/nextjs";
import { redactUrl } from "./redact-url";

/**
 * Text that may hold an address: private links lose their key ([token]), signed storage links their signature
 * ([signed]), and any other query string or fragment goes too ([query]), since codes ride in them (?invite=, ?code=).
 * A "?" only counts when it follows part of an address, so the "?" placeholders in database queries stay as they are.
 */
export const scrubText = (s: string) =>
  redactUrl(s)
    .replace(/(?<=[\w/.\]%-])\?(?!\[signed\])[^#\s]*/g, "?[query]")
    .replace(/(?<=[\w/.\]%-])#[^\s]+/g, "");

/* eslint-disable @typescript-eslint/no-explicit-any -- Sentry's event shapes differ between browser and server SDKs. */
// Every string inside, however deep (console breadcrumbs carry their arguments as nested arrays and objects).
const scrubValue = (v: any, depth: number): any => {
  if (typeof v === "string") return scrubText(v);
  if (depth > 8 || v === null || typeof v !== "object") return v;
  if (Array.isArray(v)) return v.map((x) => scrubValue(x, depth + 1));
  for (const k of Object.keys(v)) v[k] = scrubValue(v[k], depth + 1);
  return v;
};
const scrubStrings = (fields: Record<string, any> | undefined) => {
  if (fields && typeof fields === "object") scrubValue(fields, 0);
};

const scrubEvent = <E,>(event: E): E => {
  const e = event as any;
  if (e.request) {
    if (typeof e.request.url === "string") e.request.url = scrubText(e.request.url);
    // Bodies, cookies and the query never leave; of the headers, only the browser name and the (scrubbed) page before.
    delete e.request.query_string;
    delete e.request.cookies;
    delete e.request.data;
    delete e.request.env;
    const kept: Record<string, string> = {};
    for (const [k, v] of Object.entries(e.request.headers ?? {})) {
      if (/^user-agent$/i.test(k) && typeof v === "string") kept[k] = v;
      if (/^referer$/i.test(k) && typeof v === "string") kept[k] = scrubText(v);
    }
    e.request.headers = kept;
  }
  // Who it happened to is the account id at most: no address, email or name.
  if (e.user) e.user = e.user.id === undefined ? undefined : { id: e.user.id };
  if (typeof e.transaction === "string") e.transaction = scrubText(e.transaction);
  for (const ex of e.exception?.values ?? []) if (typeof ex.value === "string") ex.value = scrubText(ex.value);
  if (typeof e.message === "string") e.message = scrubText(e.message);
  scrubStrings(e.tags);
  scrubStrings(e.extra);
  for (const b of e.breadcrumbs ?? []) {
    if (typeof b.message === "string") b.message = scrubText(b.message);
    scrubStrings(b.data);
  }
  for (const sp of e.spans ?? []) scrubSpan(sp);
  if (e.contexts?.trace?.data) scrubFields(e.contexts.trace.data);
  return event;
};

// A span's fields are `data` in the classic format and `attributes` in the streamed one: both are scrubbed, so a
// change of format in the SDK can't let a private link through again.
const scrubFields = (fields: Record<string, any> | undefined) => {
  if (!fields) return;
  for (const k of Object.keys(fields)) {
    // Request and response headers (cookies, sign-in, the proxy's read mark), queries and fragments never leave.
    if (/^http\.(request|response)\.header\./i.test(k) || /x[-_]ft[-_]read/i.test(k) || /^(url\.query|http\.query|query_string|url\.fragment)$/.test(k)) delete fields[k];
  }
  scrubStrings(fields);
};
const scrubSpan = <S,>(span: S): S => {
  const sp = span as any;
  for (const k of ["description", "name"]) if (typeof sp[k] === "string") sp[k] = scrubText(sp[k]);
  scrubFields(sp.data);
  scrubFields(sp.attributes);
  return span;
};
/* eslint-enable @typescript-eslint/no-explicit-any */

/**
 * Sentry settings shared by browser, server and edge. Crash reports plus performance tracing
 * (how long pages, API routes and database calls take). No session replay and no personal data: the SDK collects
 * nothing about the person or the request (dataCollection below; sendDefaultPii no longer controls this), and every
 * report, trace and trace summary goes through the scrub above before it leaves. Private links (receipts, resets,
 * invites) reach Sentry with their key replaced by [token], and query strings as [query].
 * Off when NEXT_PUBLIC_SENTRY_DSN is unset (local development).
 */
export const sentryOptions = {
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
  enabled: !!process.env.NEXT_PUBLIC_SENTRY_DSN,
  environment: process.env.NEXT_PUBLIC_VERCEL_ENV ?? process.env.VERCEL_ENV ?? "development",
  sendDefaultPii: false,
  dataCollection: {
    userInfo: false,
    cookies: false,
    httpHeaders: false,
    httpBodies: [],
    urlQueryParams: false,
    graphQL: { document: false, variables: false },
    genAI: { inputs: false, outputs: false },
    databaseQueryData: false,
    queues: false,
    stackFrameVariables: false,
  },
  // No tracing headers on the server's own calls to other services (storage, email, database, Google). The browser
  // sets its own list: our own API only.
  tracePropagationTargets: [] as (string | RegExp)[],
  beforeSend: scrubEvent,
  // Classic (transaction) tracing, so every trace passes through scrubEvent as a whole before it is sent. The SDK's
  // default, streamed spans, skips beforeSendTransaction.
  traceLifecycle: "static" as const,
  beforeSendTransaction: scrubEvent,
  beforeSendSpan: withStaticSpan(scrubSpan),
  // Trace every request on staging; a fifth of live traffic, to stay well inside Sentry's free quota.
  tracesSampleRate: (process.env.NEXT_PUBLIC_VERCEL_ENV ?? process.env.VERCEL_ENV) === "production" ? 0.2 : 1,
};

/**
 * The trace's summary (sent with every trace, and in the tracing header our own pages send to our own API) carries
 * the page's name: a private link loses its key there too. Call right after Sentry.init, on the server and in the browser.
 */
type HookClient = {
  on(hook: "createDsc", cb: (dsc: { transaction?: string }) => void): unknown;
  on(hook: "beforeEnvelope", cb: (envelope: unknown) => void): unknown;
};
export function scrubTraceContext(client: HookClient | undefined) {
  client?.on("createDsc", (dsc) => {
    if (typeof dsc.transaction === "string") dsc.transaction = scrubText(dsc.transaction);
  });
  // Release-health sessions skip every send hook above and carry the person's IP address (and an email, when that is
  // who they are): the last step before sending takes both out. Only an account number may stay as the session's owner.
  client?.on("beforeEnvelope", (envelope) => scrubSessions(envelope));
}

/* eslint-disable @typescript-eslint/no-explicit-any -- an envelope is [headers, [itemHeader, payload][]]. */
export function scrubSessions(envelope: any) {
  for (const item of Array.isArray(envelope?.[1]) ? envelope[1] : []) {
    const [header, payload] = Array.isArray(item) ? item : [];
    if (!header || !payload || typeof payload !== "object" || !/^sessions?$/.test(header.type)) continue;
    if (payload.attrs) delete payload.attrs.ip_address;
    if (payload.did !== undefined && !/^\d+$/.test(String(payload.did))) delete payload.did;
    for (const agg of payload.aggregates ?? []) if (agg.did !== undefined && !/^\d+$/.test(String(agg.did))) delete agg.did;
  }
}
/* eslint-enable @typescript-eslint/no-explicit-any */
