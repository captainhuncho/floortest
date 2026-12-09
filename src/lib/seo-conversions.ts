/** Aggregate source and role classification for the SEO report. No visitor identifier is used or returned. */
export type Stage = "invite" | "account";
export type Group = { source: string | null; role: string | null; n: number };

const SEARCH_HOSTS = new Set([
  "google.com", "google.co.uk", "google.com.gh", "google.ca", "google.de", "google.fr", "google.es", "google.it", "google.com.au",
  "bing.com", "duckduckgo.com", "search.yahoo.com", "ecosia.org", "search.brave.com",
]);

/** Only an explicit search-engine referrer is counted as likely organic. UTM strings alone are ambiguous. */
export function sourceClass(raw: string | null): "organic" | "other" | "unknown" {
  const source = (raw ?? "").trim().toLowerCase();
  if (!source) return "unknown";
  if (source.startsWith("paid:")) return "other";
  if (!source.startsWith("ref: ")) return "unknown";
  const host = source.slice(5).replace(/^www\./, "");
  return SEARCH_HOSTS.has(host) ? "organic" : "other";
}

export function receiverClass(role: string | null, stage: Stage): "receiver" | "other" | "unknown" {
  if (stage === "invite") {
    if (["DJ", "Label / A&R", "Curator / radio"].includes(role ?? "")) return "receiver";
    return role === "Artist / producer" ? "other" : "unknown";
  }
  if (["dj", "producer_dj", "ar", "label", "radio", "curator"].includes(role ?? "")) return "receiver";
  return role === "artist" ? "other" : "unknown";
}

export function conversionCounts(groups: Group[], stage: Stage) {
  const result = { qualified: 0, likelyOrganic: 0, unattributed: 0, unknownRole: 0, senderOnly: 0 };
  for (const { source, role, n } of groups) {
    const count = Number(n);
    if (!Number.isFinite(count) || count < 0) continue;
    const receiver = receiverClass(role, stage);
    if (receiver === "other") { result.senderOnly += count; continue; }
    if (receiver === "unknown") { result.unknownRole += count; continue; }
    result.qualified += count;
    const origin = sourceClass(source);
    if (origin === "organic") result.likelyOrganic += count;
    if (origin === "unknown") result.unattributed += count;
  }
  return result;
}
