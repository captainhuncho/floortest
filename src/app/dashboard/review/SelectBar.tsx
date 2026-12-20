"use client";

import { useState, useTransition } from "react";
import { ConfirmDialog, Dialog } from "@/components/Dialog";
import { useToast } from "@/components/Toast";
import { batchTracks, type BatchAction } from "../actions/batch";
import { DESK_PRIMARY, DESK_SECONDARY } from "../DeskLook";
import { downloadedCount } from "./queueRow";
import { PlaceList } from "../PlaceList";
import type { CalloutChoice } from "./TrackSheets";

const tracks = (n: number) => `${n} track${n === 1 ? "" : "s"}`;
const WORD = "inline-flex min-h-11 items-center px-1 text-[15px] font-semibold text-bone underline-offset-4 hover:underline disabled:opacity-45";

type Props = {
  ids: number[];
  /** How many of them came from Projects: those have no sender to tell. */
  copies: number;
  callouts: CalloutChoice[];
  canDelete: boolean;
  onAll: () => void;
  onDone: () => void;
  /** Shows the new decision at once; null puts it back as the server has it. */
  onDecide: (d: "kept" | "passed" | null) => void;
  onUndecide: () => void;
};

/** Select mode's line over the list: how many are ticked and what to do with them all. */
export function SelectBar({ ids, copies, callouts, canDelete, onAll, onDone, onDecide, onUndecide }: Props) {
  const toast = useToast();
  const [busy, start] = useTransition();
  const [open, setOpen] = useState<"move" | "delete" | null>(null);
  const n = ids.length;

  const run = async (action: BatchAction, said: (done: number) => string) => {
    if (action.type === "kept" || action.type === "passed") onDecide(action.type);
    if (action.type === "clear") onDecide(null);
    try {
      const r = await batchTracks(ids, action);
      if (r.error) {
        onUndecide();
        return toast.show({ message: r.error, tone: "error" });
      }
      toast.show({ message: said(r.done) + (r.skipped ? ` (${r.skipped} skipped)` : "") });
      setOpen(null);
      onDone();
    } catch {
      onUndecide();
      toast.show({ message: "That didn't go through, so nothing changed. Check your connection and try again.", tone: "error" });
    }
  };
  const go = (action: BatchAction, said: (done: number) => string) => start(() => run(action, said));

  return (
    <div role="region" aria-label="Selected tracks" className="sticky top-0 z-20 -mx-4 mb-1 flex flex-wrap items-center gap-x-3 gap-y-2 bg-ink px-4 py-2 tab:mx-0 tab:px-0">
      <p aria-live="polite" className="min-w-28 flex-1 text-[15px] text-mute">
        {n} selected
      </p>
      <button type="button" className={WORD} disabled={busy} onClick={onAll}>
        Select all
      </button>
      {n > 0 && (
        <>
          <button type="button" className={WORD} disabled={busy} onClick={() => go({ type: "clear" }, (k) => `${tracks(k)} back in Needs review`)}>
            Needs review
          </button>
          {callouts.length > 0 && (
            <button type="button" className={WORD} disabled={busy} aria-haspopup="dialog" onClick={() => setOpen("move")}>
              Move to…
            </button>
          )}
          <a
            className={WORD}
            href={`/api/export?ids=${ids.join(",")}&files=1&name=${encodeURIComponent("FloorTest - Selected")}`}
            onClick={() => {
              toast.show({ message: downloadedCount(n, copies) });
              // After the browser has followed the link.
              setTimeout(onDone);
            }}
          >
            Download
          </a>
          {canDelete && (
            <button type="button" className={`${WORD} text-danger!`} disabled={busy} aria-haspopup="dialog" onClick={() => setOpen("delete")}>
              Delete
            </button>
          )}
        </>
      )}
      <span className="flex gap-2 max-tab:w-full">
        <button type="button" className={`${DESK_SECONDARY} flex-1 whitespace-nowrap`} disabled={busy || !n} onClick={() => go({ type: "passed" }, (k) => `${tracks(k)}: Not for me`)}>
          Not for me
        </button>
        <button type="button" className={`${DESK_PRIMARY} flex-1`} disabled={busy || !n} onClick={() => go({ type: "kept" }, (k) => `${tracks(k)}: Kept`)}>
          Keep
        </button>
      </span>
      <Dialog open={open === "move"} onClose={() => setOpen(null)} busy={busy} title="Move to">
        <PlaceList places={callouts} busy={busy} onPick={(c) => go({ type: "move", collection: c.id }, (k) => `Moved ${tracks(k)} to ${c.name}`)} />
      </Dialog>
      <ConfirmDialog
        open={open === "delete"}
        onClose={() => setOpen(null)}
        danger
        title={`Delete ${tracks(n)}?`}
        body="The files are removed for good and senders see them as removed."
        confirmLabel="Delete"
        onConfirm={() => run({ type: "delete", confirm: "delete" }, (k) => `${tracks(k)} deleted`)}
      />
    </div>
  );
}
