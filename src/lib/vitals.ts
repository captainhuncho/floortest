import type { Metric } from "web-vitals";

/**
 * Google's page measures, through web-vitals (the library Vercel Speed Insights and Chrome's own reports use).
 * "load" keeps its name for first content (FCP) so older rows still line up. CLS has no unit; it's stored x1000.
 */
const VITALS: Record<Metric["name"], string> = { FCP: "load", LCP: "lcp", CLS: "cls", INP: "inp", TTFB: "ttfb" };
export const vitalRow = (m: Pick<Metric, "name" | "value" | "navigationType">, path: string) => {
  // A page restored from the back/forward cache shows at once and would make loads look faster than they are.
  if (m.navigationType === "back-forward-cache" || m.navigationType === "back-forward") return null;
  const ms = Math.round(m.name === "CLS" ? m.value * 1000 : m.value);
  if (!Number.isFinite(ms) || ms < 0 || ms > 60_000) return null;
  return { kind: VITALS[m.name], path, target: "page", ms };
};
