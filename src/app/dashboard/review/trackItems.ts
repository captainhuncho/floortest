import type { DeskIconName } from "../DeskLook";
import type { QueueCan, QueueRow } from "./queueRow";

/** What a menu item does: the list acts on it at once, or a small window opens for it (TrackSheets.tsx). */
export type TrackAction =
  | "keep" | "pass" | "later" | "back" | "folderKeep" | "folderPass" | "shortlist" | "copy"
  | "note" | "reply" | "playedOut" | "prep" | "move" | "details" | "report" | "delete";

export type TrackItem = { label: string; icon: DeskIconName; danger?: boolean } & ({ act: TrackAction } | { href: string; download?: boolean });

/** The track's own review page: the team's comments, its stems and its history. */
export const fullReview = (id: number) => `/dashboard/review?view=queue&s=all&t=${id}&full=1`;

/** The menu's items for one track, in the drawn order; "-" is a line between groups, any other string a small heading. */
export function trackItems(r: QueueRow, can: QueueCan, callouts: number): (TrackItem | string)[] {
  const waiting = !r.decision;
  const kept = r.decision === "kept";
  const sent = r.canReply !== false;
  const out: (TrackItem | string | false)[] = [
    !kept && { label: "Keep", icon: "check", act: "keep" },
    r.decision !== "passed" && { label: "Not for me", icon: "x", act: "pass" },
    waiting && { label: "Later", icon: "clock", act: "later" },
    !waiting && { label: "Back to Needs review", icon: "queue", act: "back" },
    waiting && !!r.folder && { label: `Keep all undecided in ${r.folder.title}`, icon: "check", act: "folderKeep" },
    waiting && !!r.folder && { label: "Not for me: all undecided", icon: "x", act: "folderPass" },
    "-",
    sent && { label: "Add a note", icon: "note", act: "note" },
    can.team && "Team note",
    can.team && { label: r.shortlisted ? "Remove from shortlist" : "Shortlist", icon: "star", act: "shortlist" },
    can.team && { label: "Comment for the team", icon: "chat", href: fullReview(r.id) },
    "-",
    sent && { label: `Reply to ${r.sender}`, icon: "reply", act: "reply" },
    kept && !r.playedOut && can.playOut && sent &&
      (r.okToPlay ? { label: "Played it out", icon: "check", act: "playedOut" } : { label: "Evaluation only: ask before playing it out", icon: "info", act: "reply" }),
    kept && { label: "Energy and cues", icon: "bars", act: "prep" },
    can.stems && sent && { label: "Stems", icon: "wave", href: fullReview(r.id) },
    "-",
    { label: "Download", icon: "dl", href: `/api/tracks/${r.id}/download`, download: true },
    { label: "Copy link", icon: "link", act: "copy" },
    callouts > (r.callout ? 1 : 0) && { label: "Move to callout", icon: "folder", act: "move" },
    { label: "Details", icon: "info", act: "details" },
    "-",
    { label: "Report", icon: "shield", act: "report" },
    can.manage && { label: "Delete", icon: "trash", act: "delete", danger: true },
  ];
  return out.filter((i) => i !== false);
}
