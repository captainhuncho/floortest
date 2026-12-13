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
/** The route that sets the same cookie from the server, so Safari keeps it the full year (board #562). */
export const CONSENT_ROUTE = "/api/consent";
const CONSENT_EVENT = "ft:consent";

export function parseConsent(value: string | null | undefined): Consent {
  return value === "accepted" || value === "rejected" ? value : null;
}

export function consentFromCookieHeader(header: string): Consent {
  for (const part of header.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === CONSENT_COOKIE) return parseConsent(rest.join("="));
  }
  return null;
}

// Once analytics or Sentry may have started on this page, a later "Not now" has to reload to stop them.
let acceptedOnThisPage = false;
export const acceptedEarlierOnThisPage = () => acceptedOnThisPage;

export function readConsent(): Consent {
  const consent = typeof document === "undefined" ? null : consentFromCookieHeader(document.cookie);
  if (consent === "accepted") acceptedOnThisPage = true;
  return consent;
}

function announce(consent: Consent) {
  window.dispatchEvent(new CustomEvent<Consent>(CONSENT_EVENT, { detail: consent }));
}

export function writeConsent(consent: "accepted" | "rejected") {
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${CONSENT_COOKIE}=${consent}; Max-Age=${CONSENT_MAX_AGE}; Path=/; SameSite=Lax${secure}`;
  if (consent === "accepted") acceptedOnThisPage = true;
  announce(consent);
  persist("POST", consent);
}

/**
 * Asks the server to set (or clear) the same cookie: Safari caps a cookie the page writes itself at 7 days, but keeps
 * one the server sets for its full year. `keepalive` lets it finish when "Not now" reloads the page. If it fails, the
 * page's own copy still holds the choice, as before.
 */
let persisting: Promise<unknown> = Promise.resolve();

function persist(method: "POST" | "DELETE", consent?: "accepted" | "rejected") {
  // One after another, so "Cookie settings" then a new choice can't arrive at the server in the wrong order.
  persisting = persisting.then(() => send(method, consent));
}

function send(method: "POST" | "DELETE", consent?: "accepted" | "rejected") {
  try {
    return fetch(CONSENT_ROUTE, {
      method,
      credentials: "same-origin",
      keepalive: true,
      headers: consent ? { "content-type": "application/json" } : undefined,
      body: consent ? JSON.stringify({ value: consent }) : undefined,
    }).catch(() => {});
  } catch {
    return Promise.resolve();
  }
}

/** "Cookie settings": forget the choice so the banner asks again. */
export function clearConsent() {
  document.cookie = `${CONSENT_COOKIE}=; Max-Age=0; Path=/; SameSite=Lax`;
  announce(null);
  persist("DELETE");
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
