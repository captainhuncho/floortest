"use client";

import { useRef, useTransition } from "react";
import { usePlayer, type PlayerTrack } from "@/components/Player";
import { useToast } from "@/components/Toast";
import { inTurn } from "@/lib/in-turn";
import { decideTrack, undoDecision } from "./actions/review";
import { DESK_OUTLINE, DESK_PRIMARY } from "./DeskLook";

/**
 * Not for me and Keep under a waiting track in the full player. The same server actions as the Queue
 * (actions/review.ts): the screen changes at once and goes back, with a message, if the server says no.
 * No Played out here: it may only show when this person may mark it and the track allows it (never for an
 * evaluation-only track), and the player doesn't carry either fact. The track's own page has it.
 */
export function PlayerActions({ track }: { track: PlayerTrack }) {
  const { markDecision } = usePlayer();
  const toast = useToast();
  const [busy, start] = useTransition();
  // A second tap before the first answer comes back sends nothing.
  const sending = useRef(false);

  const decide = (to: "kept" | "passed") => {
    if (busy || sending.current) return;
    sending.current = true;
    const before = track.decision ?? null;
    const failed = (back = before) => {
      markDecision(track.id, back);
      toast.show({ message: `Couldn't save that for “${track.title}”. Nothing changed. Try again.`, tone: "error", track: track.id });
    };
    markDecision(track.id, to);
    start(async () => {
      try {
        const token = await inTurn(track.id, () => decideTrack(track.id, to));
        // No token: the desk owner's or an admin's call stands, or this desk is read-only here.
        if (!token) return failed();
        toast.show({
          track: track.id,
          message: to === "kept" ? `“${track.title}” added to Prepare for set` : `Not for me: “${track.title}”`,
          action: {
            label: "Undo",
            run: async () => {
              markDecision(track.id, token.prev.decision);
              const undone = await inTurn(track.id, () => undoDecision(token)).catch(() => false);
              if (undone) toast.answered(track.id);
              else failed(to);
              return undone;
            },
          },
        });
      } catch {
        failed();
      } finally {
        sending.current = false;
      }
    });
  };

  return (
    <div className="flex gap-3">
      <button type="button" onClick={() => decide("passed")} disabled={busy} className={`${DESK_OUTLINE} flex-1`}>
        Not for me
      </button>
      <button type="button" onClick={() => decide("kept")} disabled={busy} className={`${DESK_PRIMARY} flex-1`}>
        Keep
      </button>
    </div>
  );
}
