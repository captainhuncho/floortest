import type { Notice } from "@/lib/notifications";

/**
 * A bell row as the desk shows it (new design, 19 Dec). One new track leads with the track's name, then "{sender} sent
 * a track"; every other notice keeps its own words. The list carries finished sentences (lib/notifications.ts, shared
 * with the phone app), so a track's name and sender are read back out of them: the sender is what comes before the
 * first " · ", where the callout's name starts.
 */
export function noticeWords(n: Pick<Notice, "id" | "title" | "detail">): { name: string; line: string; track: boolean } {
  const NEW = "New track: ";
  if (!/^e\d+$/.test(n.id) || !n.title.startsWith(NEW) || !n.detail.startsWith("from ")) return { name: n.title, line: n.detail, track: false };
  const sender = n.detail.slice("from ".length).split(" · ")[0];
  // A copy added from the desk's own projects: nobody sent it.
  return { name: n.title.slice(NEW.length), line: sender === "your projects" ? n.detail : `${sender} sent a track`, track: true };
}

/** Live alerts ("paused", "full") are true right now, so they have no time; everything else happened at one. */
export const hasTime = (n: Pick<Notice, "id">) => /\d$/.test(n.id);
