import "server-only";
import { cleanText } from "@/lib/clean-text";
import { asPerson, asSystem, q } from "@/lib/db";
import { resetIfProfilesChanged } from "@/lib/accounts";
import { LINK_FIELD_CHARS, MAX_LINKS, profileKey, slotLink, type ProfileLink } from "@/lib/socials";
import { recordIncident } from "@/lib/incidents";

/**
 * The owner's own Settings saves (B8, Backend slice 1): run as the person, so the database allows only the owner's own
 * row and only these columns (migrations 0108 and 0132). The action (src/app/dashboard/actions/settings.ts) and the
 * test (tests/person-settings.test.ts) run these exact statements.
 */
export const ALERTS_SQL =
  "UPDATE users SET notify_submissions = ?, digest_hour = ?, quiet_start = ?, quiet_end = ?, notify_alerts = ?, notify_product = ?, notify_marketing = ?, tz = ? WHERE id = ?";
export const PROFILE_SQL = "UPDATE users SET name = ?, first_name = ?, last_name = ?, kind = ?, kind_note = ?, tools = ? WHERE id = ?";
export const NOT_SAVED = "Couldn't save your settings. Reload the page and try again.";

export type Alerts = {
  mode: "instant" | "digest" | "off";
  digestHour: number;
  quietStart: number | null;
  quietEnd: number | null;
  alerts: boolean;
  product: boolean;
  marketing: boolean;
  tz: string;
};

/**
 * Saves the alerts and contact choices; null when saved, else the message to show. The consent times are set by the
 * database in the same statement (trigger users_consent_times, migration 0134): kept while still given, set when newly
 * given, cleared when taken back.
 */
export async function saveAlerts(person: number, desk: number, a: Alerts): Promise<string | null> {
  return guarded("alerts", () =>
    asPerson(person, () => q.run(ALERTS_SQL, a.mode, a.digestHour, a.quietStart, a.quietEnd, a.alerts ? 1 : 0, a.product ? 1 : 0, a.marketing ? 1 : 0, a.tz, desk)),
  );
}

/**
 * Runs a save and turns any failure into the message to show, never an error page: a refused write (as after a rollback
 * to code that writes a column the person role no longer may) is logged for ops as an incident (Desk's gate note, 6 Nov).
 */
async function guarded(what: string, save: () => Promise<{ changes: number }>): Promise<string | null> {
  try {
    return (await save()).changes ? null : NOT_SAVED;
  } catch (e) {
    // A redirect or notFound from Next.js passes through (their errors carry a digest starting NEXT_).
    const digest = (e as { digest?: unknown })?.digest;
    if (typeof digest === "string" && digest.startsWith("NEXT_")) throw e;
    console.error(`[settings] ${what} save failed`, e); // the full error for diagnosis, server-side only
    // Only the database's error code in the incident: the message could repeat a value from the form.
    await recordIncident("server_error", `A Settings ${what} save failed`, `code ${(e as { code?: string })?.code ?? "unknown"}`).catch(() => {});
    return NOT_SAVED;
  }
}

export type Profile = { name: string; firstName: string; lastName: string; kind: string | null; kindNote: string; tools: string | null };

/** Saves the profile fields; null when saved, else the message to show. */
export async function saveProfile(person: number, desk: number, p: Profile): Promise<string | null> {
  return guarded("profile", () => asPerson(person, () => q.run(PROFILE_SQL, p.name, p.firstName, p.lastName, p.kind, p.kindNote, p.tools, desk)));
}

export const ROLE_LINE_MAX = 60;
export type PublicPage = { style: "classic" | "stage"; roleLine: string; links: ProfileLink[] };

/**
 * The public page's profile slots, from parallel platform and url lists (Settings on the web, the app's
 * POST /api/v1/settings/profile): one slot per profile, de-duplicated, up to MAX_LINKS. An error to show, or the links.
 */
export function readProfileLinks(platforms: string[], urls: string[]): ProfileLink[] | { error: string } {
  const links: ProfileLink[] = [];
  for (const [i, raw] of urls.map((u) => String(u).slice(0, LINK_FIELD_CHARS)).entries()) {
    if (!raw.trim()) continue;
    const r = slotLink(platforms[i] ?? "website", raw);
    if ("error" in r) return { error: r.error };
    if (!links.some((l) => profileKey(l) === profileKey(r))) links.push(r);
  }
  return links.length > MAX_LINKS ? { error: `Up to ${MAX_LINKS} profiles.` } : links;
}

/**
 * Saves the page style, role line and profile links of the signed-in person's own desk. The app's on purpose (B8, Safety
 * 5 Nov): a team admin edits the desk owner's row, and a database rule for that can't be limited to these columns; one
 * fixed statement, these columns, the desk id from the session only. Only a different profile takes Verified away.
 */
export async function savePublicPage(deskId: number, savedLinks: string | null, page: PublicPage) {
  await asSystem(() =>
    q.run("UPDATE users SET page_style = ?, role_line = ?, links = ? WHERE id = ?", page.style, cleanText(page.roleLine, ROLE_LINE_MAX), JSON.stringify(page.links), deskId),
  );
  await resetIfProfilesChanged(deskId, savedLinks, page.links);
}

/** Settings → Receiving: move the link to the newest open collection when a callout closes. Same rule as savePublicPage. */
export async function setReroute(deskId: number, on: boolean) {
  await asSystem(() => q.run("UPDATE users SET reroute_closed = ? WHERE id = ?", on ? 1 : 0, deskId));
}

/** For tests only: the same guard the saves use. */
export const guardedForTest = guarded;
