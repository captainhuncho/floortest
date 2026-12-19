"use client";

import { useState } from "react";
import { Dialog } from "@/components/Dialog";
import { SendFeedbackRow } from "../../FeedbackButton";
import { ShortcutsSwitch } from "../ShortcutsSwitch";
import { Chevron, ROW_PRESS, RowText } from "./rows";

/** Feedback: the same form as before, in place under its row. */
export function FeedbackRow() {
  return (
    <div className="border-t border-line px-4">
      <SendFeedbackRow>
        <span className="flex min-h-10 w-full items-center gap-3.5 text-[16px]">
          <RowText icon="chat" title="Feedback" sub="Straight to the FloorTest team." />
          <Chevron />
        </span>
      </SendFeedbackRow>
    </div>
  );
}

// Only keys that reach the page: browsers may keep ⌘1 to ⌘5 for their own tabs, so those are not listed.
const KEYS: [string, string][] = [
  ["Play or pause", "Space"],
  ["Keep", "K"],
  ["Not for me", "X"],
  ["Reply", "R"],
  ["Undo", "U or ⌘Z"],
  ["Next track", "J"],
  ["Move in the list", "↑ ↓"],
  ["Back or forward 10 seconds", "← →"],
  ["Jump to 25, 50, 75 or 90%", "1 to 4"],
  ["Volume", "Shift ↑ ↓"],
  ["Mute", "M"],
  ["Search", "⌘K or ⌘F"],
  ["Settings", "⌘,"],
];

/** Keyboard shortcuts: the list of keys, and the switch that turns the letter keys off in this browser. */
export function ShortcutsRow() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" aria-haspopup="dialog" onClick={() => setOpen(true)} className={ROW_PRESS}>
        <RowText icon="keys" title="Keyboard shortcuts" />
        <Chevron />
      </button>
      <Dialog open={open} onClose={() => setOpen(false)} title="Keyboard shortcuts">
        <ShortcutsSwitch />
        <dl className="mt-3 rounded-[14px] border border-line bg-card px-4 text-[15px]">
          {KEYS.map(([what, keys]) => (
            <div key={what} className="flex min-h-11 items-center justify-between gap-4 border-t border-line py-1.5 first:border-t-0">
              <dt>{what}</dt>
              <dd className="shrink-0 font-semibold">{keys}</dd>
            </div>
          ))}
        </dl>
      </Dialog>
    </>
  );
}
