/**
 * The visitor's cookie-banner choice (owner's rule, 20 Oct 2026): Vercel Analytics and browser Sentry run only after
 * "accepted"; "rejected" or no choice yet means neither loads. Turnstile on the forms that need it stays on as strictly
 * necessary. The choice lives in a first-party cookie for a year; any link to `#cookie-settings` reopens the banner.
 */
export type Consent = "accepted" | "rejected" | null;

export const CONSENT_COOKIE = "ft_consent";
export const COOKIE_SETTINGS_HASH = "#cookie-settings";
const CONSENT_DAYS = 365;
/** A year, in seconds: how long the choice is kept. */
export const CONSENT_MAX_AGE = CONSENT_DAYS * 86_400;
const CONSENT_EVENT = "ft:consent";

export function parseConsent(value: string | null | undefined): Consent {
  return value === "accepted" || value === "rejected" ? value : null;
}

function cookieValue(header: string, cookie: string) {
  for (const part of header.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === cookie) return rest.join("=");
  }
  return null;
}

/**
 * What the cookies say: the choice, the number of the action that wrote it (`accepted.<seq>`; 0 for a choice saved
 * before numbers existed) and the floor, the number of the last "Not now" or "Cookie settings" (CONSENT_FLOOR_COOKIE).
 */
export function cookieState(header: string) {
  const [value, n] = (cookieValue(header, CONSENT_COOKIE) ?? "").split(".");
  return { consent: parseConsent(value), seq: parseSeq(n) ?? 0, floor: parseSeq(cookieValue(header, CONSENT_FLOOR_COOKIE)) ?? 0 };
}

/**
 * The choice in force. A choice older than the floor counts as none: an Accept whose answer landed after a later
 * "Not now" or "Cookie settings" starts nothing, in any tab, even after the tab that withdrew has closed.
 */
export function consentFromCookieHeader(header: string): Consent {
  const { consent, seq, floor } = cookieState(header);
  return seq < floor ? null : consent;
}

// Once analytics or Sentry may have started on this page, a later "Not now" has to reload to stop them.
let acceptedOnThisPage = false;
export const acceptedEarlierOnThisPage = () => acceptedOnThisPage;

/**
 * The visitor's last action wins, whatever order the server's answers land in (Safety, 14 Dec). Every choice and every
 * "Cookie settings" carries a sequence number (microseconds since 1970, always rising on a page), kept in the choice
 * itself (`accepted.<seq>`). "Not now" and "Cookie settings" also raise the floor (CONSENT_FLOOR_COOKIE), which Accept
 * never writes, so an Accept answered late can't lower it: anything older than the floor counts as no choice (see
 * consentFromCookieHeader). This tab also keeps the number and kind of its own last action in sessionStorage (it
 * survives the reload "Not now" does), so it shows its own last action and writes it back over a late answer. The
 * server sets both cookies for the year and ignores a write older than what the browser holds. Both are strictly
 * necessary and first-party; neither identifies anyone.
 */
export const CONSENT_FLOOR_COOKIE = "ft_consent_floor";
const LAST_ACTION_KEY = "ft_consent_last";
type Action = "accepted" | "rejected" | "withdrawn";
type LastAction = { seq: number; action: Action };

/** A sequence number is a positive whole number; anything else is no number at all. */
export function parseSeq(value: unknown): number | null {
  const n = typeof value === "string" ? Number(value) : value;
  return typeof n === "number" && Number.isSafeInteger(n) && n > 0 ? n : null;
}

let issued = 0;
/** Above now, everything this page issued, this tab's last action, and the cookies' choice and floor (a floor written
 *  by a clock running ahead must not make a later real choice read as none). */
function nextSeq() {
  const held = typeof document === "undefined" ? { seq: 0, floor: 0 } : cookieState(document.cookie);
  issued = Math.max(Date.now() * 1000, issued + 1, (lastAction()?.seq ?? 0) + 1, held.seq + 1, held.floor + 1);
  return issued;
}

function lastAction(): LastAction | null {
  try {
    const raw = sessionStorage.getItem(LAST_ACTION_KEY);
    const [seq, action] = (raw ?? "").split(":");
    const n = parseSeq(seq);
    return n && (action === "accepted" || action === "rejected" || action === "withdrawn") ? { seq: n, action } : null;
  } catch {
    return memoryLast;
  }
}

/** Where storage is blocked (some private modes), the page keeps its own last action in memory instead. */
let memoryLast: LastAction | null = null;
function remember(last: LastAction) {
  memoryLast = last;
  try {
    sessionStorage.setItem(LAST_ACTION_KEY, `${last.seq}:${last.action}`);
  } catch {
    // Memory only.
  }
}

/** The cookies an action sets, as `name=value; Max-Age=…` pairs: the page and the server write the same ones. */
export function consentCookies(consent: Consent, seq: number): [string, string, number][] {
  const out: [string, string, number][] = [[CONSENT_COOKIE, consent ? `${consent}.${seq}` : "", consent ? CONSENT_MAX_AGE : 0]];
  // Accept never touches the floor, so its answer landing late can't lower it.
  if (consent !== "accepted") out.push([CONSENT_FLOOR_COOKIE, String(seq), CONSENT_MAX_AGE]);
  return out;
}

function setPageCookies(consent: Consent, seq: number) {
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  for (const [name, value, maxAge] of consentCookies(consent, seq)) document.cookie = `${name}=${value}; Max-Age=${maxAge}; Path=/; SameSite=Lax${secure}`;
}

/** Wait at most this long for the server; the page's own copy already holds the choice either way. */
export const CONSENT_REQUEST_TIMEOUT_MS = 5_000;

/**
 * Asks the server to set (or clear) the same cookies: Safari caps a cookie the page writes itself at 7 days, but keeps
 * one the server sets for its full year. Sent at once, never queued behind an earlier one, so a reload straight after
 * can't stop it (`keepalive` carries a request already started past the reload). If it fails, the page's copy holds.
 */
function send(consent: Consent, seq: number) {
  try {
    // Our own route (src/app/api/consent), which sets the same cookies from the server.
    void fetch("/api/consent", {
      method: consent ? "POST" : "DELETE",
      credentials: "same-origin",
      keepalive: true,
      signal: AbortSignal.timeout(CONSENT_REQUEST_TIMEOUT_MS),
      headers: { "content-type": "application/json" },
      body: JSON.stringify(consent ? { value: consent, seq } : { seq }),
    }).catch(() => {});
  } catch {
    // The page's copy holds the choice.
  }
}

function act(action: Action) {
  const seq = nextSeq();
  const consent: Consent = action === "withdrawn" ? null : action;
  remember({ seq, action });
  setPageCookies(consent, seq);
  if (consent === "accepted") acceptedOnThisPage = true;
  announce(consent);
  send(consent, seq);
}

/** Writes this tab's last action again over a cookie that came back older (an answer that landed late). */
let repairedSeq = 0;
function repair(last: LastAction) {
  if (repairedSeq === last.seq) return;
  repairedSeq = last.seq;
  const consent: Consent = last.action === "withdrawn" ? null : last.action;
  setPageCookies(consent, last.seq);
  send(consent, last.seq);
}

/** Whether the cookies hold exactly this action. */
function holds(state: ReturnType<typeof cookieState>, last: LastAction) {
  return last.action === "withdrawn" ? state.consent === null && state.floor === last.seq : state.consent === last.action && state.seq === last.seq;
}

export function readConsent(): Consent {
  if (typeof document === "undefined") return null;
  const state = cookieState(document.cookie);
  let consent = consentFromCookieHeader(document.cookie);
  const last = lastAction();
  // This tab's own last action, unless another tab has acted since (a higher number in the cookies): it counts, and
  // is written back over a late answer that replaced it.
  if (last && last.seq >= Math.max(state.seq, state.floor) && !holds(state, last)) {
    consent = last.action === "withdrawn" ? null : last.action;
    const needs = last;
    queueMicrotask(() => repair(needs));
  }
  if (consent === "accepted") acceptedOnThisPage = true;
  return consent;
}

function announce(consent: Consent) {
  window.dispatchEvent(new CustomEvent<Consent>(CONSENT_EVENT, { detail: consent }));
}

export function writeConsent(consent: "accepted" | "rejected") {
  act(consent);
}

/** "Cookie settings": forget the choice so the banner asks again. */
export function clearConsent() {
  act("withdrawn");
}

export function onConsentChange(listener: (consent: Consent) => void) {
  const handler = (event: Event) => listener((event as CustomEvent<Consent>).detail);
  window.addEventListener(CONSENT_EVENT, handler);
  return () => window.removeEventListener(CONSENT_EVENT, handler);
}

/**
 * Whether this request is for the ops host (owner, 4 Nov 2026: the live site has the cookie banner, ops doesn't). The
 * ops host serves only the admin area for staff, so there is no banner there and nothing optional loads: no Vercel
 * Analytics, no browser Sentry, whatever an earlier visit chose. Local and previews share one address with the app,
 * so they count as the main site.
 */
export function isOpsHost(host: string | null | undefined, appUrl: string, opsUrl: string): boolean {
  if (!host || opsUrl === appUrl) return false;
  try {
    return new URL(opsUrl).host === host;
  } catch {
    return false;
  }
}

/** In the browser: the root layout marks the ops host with `data-site="ops"` on <html>. */
export const OPS_SITE = "ops";
export const onOpsSite = () => typeof document !== "undefined" && document.documentElement.dataset.site === OPS_SITE;
