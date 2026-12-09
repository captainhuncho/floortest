import type { Consent } from "@/lib/consent";

/**
 * Where a visitor came from (utm tags, a paid click id, or the referring site), kept for the visit in sessionStorage so
 * sign-up and waitlist forms can send it. Owner, 4 Dec 2026: this waits for Accept on the cookie banner. Before Accept,
 * after "Not now", or with no choice yet, nothing is read or stored, and anything kept from an earlier Accept is removed.
 */
export const SOURCE_KEY = "floortest-source";

export type SourceStore = Pick<Storage, "getItem" | "setItem" | "removeItem">;
export type Landing = { search: string; referrer: string; hostname: string };

/** "utm_source / utm_medium / utm_campaign", "paid: click-id" or "ref: host" from this page's address. */
export function sourceFromLanding({ search, referrer, hostname }: Landing): string {
  const p = new URLSearchParams(search);
  const utm = ["utm_source", "utm_medium", "utm_campaign"]
    .map((k) => (p.get(k) || "").trim().slice(0, 60))
    .filter(Boolean)
    .join(" / ");
  const paidClick = ["gclid", "gbraid", "wbraid", "msclkid"].some((k) => p.has(k));
  let ref = "";
  try {
    const host = referrer ? new URL(referrer).hostname : "";
    if (host && host !== hostname) ref = `ref: ${host}`;
  } catch {}
  return (paidClick ? "paid: click-id" : utm || ref).slice(0, 200);
}

/** The visit's first touch, stored only once the visitor has accepted; "" otherwise. */
export function firstTouchSource(consent: Consent, store: SourceStore, landing: Landing): string {
  try {
    if (consent !== "accepted") {
      store.removeItem(SOURCE_KEY);
      return "";
    }
    const saved = store.getItem(SOURCE_KEY);
    if (saved !== null) return saved;
    const v = sourceFromLanding(landing);
    store.setItem(SOURCE_KEY, v);
    return v;
  } catch {
    return "";
  }
}
