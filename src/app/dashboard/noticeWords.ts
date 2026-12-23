import { ago } from "@/lib/format";
import type { Notice } from "@/lib/notifications";

/**
 * A bell row as the desk shows it (new design, 19 Dec). One new track leads with the track's name, then "{sender} sent
 * a track"; every other notice keeps its own words. The list carries finished sentences (lib/notifications.ts, shared
 * with the phone app), so a track's name and sender are read back out of them. A " · " may start the callout's name or
 * be part of the sender's, so a line with one stays whole: part of a name never shows as all of it.
 */
export function noticeWords(n: Pick<Notice, "id" | "title" | "detail">): { name: string; line: string; track: boolean } {
  const NEW = "New track: ";
  if (!/^e\d+$/.test(n.id) || !n.title.startsWith(NEW) || !n.detail.startsWith("from ")) return { name: n.title, line: n.detail, track: false };
  const sender = n.detail.slice("from ".length);
  // "your projects": a copy added from the desk's own projects, so nobody sent it.
  const whole = sender.includes(" · ") || sender === "your projects";
  return { name: n.title.slice(NEW.length), line: whole ? n.detail : `${sender} sent a track`, track: true };
}

/** How long ago, short: "1h", "2d". Null for live alerts ("paused", "full"): they are true right now. */
export const noticeTime = (n: Pick<Notice, "id" | "at">, now = Date.now()) => (/\d$/.test(n.id) ? ago(n.at, now).replace(/ ago$/, "") : null);
