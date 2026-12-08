"use client";

import { useEffect, useRef, useState } from "react";
import { isTyping } from "@/components/Player";
import { overlayOpen, shortcutsOn } from "@/components/useShortcuts";
import type { ReplyResult } from "../actions/review";
import { MoreMenu, type ReportProps } from "./MoreMenu";
import { InfoButton } from "./ReviewInfo";
import type { Step } from "./QueueState";
import { ReplyPanel } from "./ReplyCard";

/** Info, beside More above the hero card: the same 44px square. */
const SQUARE = "grid size-11 shrink-0 place-items-center rounded-lg text-bone transition-colors hover:bg-well";

/**
 * Info and More above the hero card (direction D on review card option 1; owner, 20 Nov). Info opens the track's
 * facts and the sender's record; Reply, Download, the moves between tracks, Move, Report and Delete live in More. R
 * (from anywhere outside a field) still opens the reply panel, from the More button so focus comes back there.
 */
/** `onReply` missing: no Reply in the menu and no R shortcut (a copy added from Projects has no sender, board #406). */
export function PanelCalls({
  trackId,
  href,
  senderName,
  onReply,
  prev,
  next,
  move,
  project,
  report,
  onDelete,
}: {
  trackId: number;
  href: string;
  senderName: string;
  onReply?: (fd: FormData) => Promise<ReplyResult>;
  prev: Step;
  next: Step;
  move?: React.ReactNode;
  project?: React.ReactNode;
  report?: ReportProps;
  onDelete?: () => Promise<void>;
}) {
  const [replying, setReplying] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!onReply) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target) || e.key.toLowerCase() !== "r") return;
      // Single-key shortcuts are switched off in this browser (Settings → Account).
      if (!shortcutsOn()) return;
      // Another layer is open (More, a confirm): R belongs to it.
      if (overlayOpen()) return;
      e.preventDefault();
      // From the More button, so closing the panel puts focus back there and not at the top of the page.
      wrap.current?.querySelector<HTMLButtonElement>('button[aria-label="More"]')?.focus({ preventScroll: true });
      setReplying(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onReply]);
  return (
    <div ref={wrap} className="flex shrink-0 items-center gap-1">
      <InfoButton className={SQUARE} />
      <MoreMenu trackId={trackId} href={href} onReply={onReply ? () => setReplying(true) : undefined} download={`/api/tracks/${trackId}/download`} prev={prev} next={next} move={move} project={project} report={report} onDelete={onDelete} />
      {onReply && <ReplyPanel open={replying} onClose={() => setReplying(false)} senderName={senderName} onReply={onReply} />}
    </div>
  );
}
