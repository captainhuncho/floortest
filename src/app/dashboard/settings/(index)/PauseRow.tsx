"use client";

import { useState, useTransition } from "react";
import { useToast } from "@/components/Toast";
import { useBrowserValue } from "@/components/useBrowserValue";
import { pauseLink } from "../../actions/desk";
import { DESK_SECONDARY } from "../../DeskLook";
import { DeskSwitch } from "../../DeskSwitch";
import { FIELD_LABEL } from "../../kitButtons";
import { pauseWords, type TeamDesk } from "../../linkWords";
import { useLinkPause } from "../../useLinkPause";
import { ROW, RowText } from "./rows";

export type PauseFacts = { on: boolean; until: string | null; untilTs: number | null; message: string };

/** A timestamp as YYYY-MM-DD in this browser's time zone, or "" for none. */
function localDate(ts: number | null) {
  if (!ts) return "";
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/**
 * "Pause your link": the switch is on while the link is paused, and flips at once (it undoes itself, with a message,
 * if the server says no). While paused, the note senders see and the return date open under the row. On a team's desk
 * the row names that desk (`desk`) and shows its address, so it isn't taken for your own link.
 */
export function PauseRow({ pause, desk, address }: { pause: PauseFacts; desk: TeamDesk; address: string }) {
  const { paused, busy, flip } = useLinkPause(pause.on, pause.message, desk);
  const [, start] = useTransition();
  const toast = useToast();
  // The return date in the browser's own calendar; a date the person picks stays until the server's changes.
  const saved = useBrowserValue(() => localDate(pause.untilTs), "");
  const [picked, setPicked] = useState<{ for: number | null; value: string } | null>(null);
  const until = picked && picked.for === pause.untilTs ? picked.value : saved;

  const words = pauseWords(desk, { paused, until: pause.on ? pause.until : null });
  const sub = desk ? (
    <>
      <span className="block wrap-anywhere">{address}</span>
      <span className="block wrap-anywhere">{words.status}</span>
    </>
  ) : (
    words.status
  );

  return (
    <div className="border-t border-line first:border-t-0">
      <div className={`${ROW} border-t-0`}>
        <RowText icon="pauseRing" title={words.title} sub={sub} />
        <DeskSwitch on={paused} label={desk ? `${words.title}, ${address}` : words.title} busy={busy} onClick={flip} />
      </div>
      {paused && (
        <details className="px-4 pb-3">
          <summary className="flex min-h-11 cursor-pointer list-none items-center text-[15px] text-mute underline underline-offset-[3px] [&::-webkit-details-marker]:hidden">
            Message and return date
          </summary>
          <form
            className="space-y-3 pt-1"
            action={(fd) =>
              start(async () => {
                fd.set("tz", String(new Date().getTimezoneOffset()));
                await pauseLink(fd);
                toast.show({ message: words.saved });
              })
            }
          >
            <label className="block space-y-1.5">
              <span className={FIELD_LABEL}>{words.field}</span>
              <textarea name="message" defaultValue={pause.message} key={pause.message} maxLength={280} className="input min-h-16 resize-y text-[16px]!" placeholder="On tour until mid-October. Send the new stuff then." />
            </label>
            <label className="block space-y-1.5">
              <span className={FIELD_LABEL}>Back on (optional)</span>
              <input name="until" type="date" value={until} onChange={(e) => setPicked({ for: pause.untilTs, value: e.target.value })} className="input text-[16px]!" />
            </label>
            <button className={DESK_SECONDARY} disabled={busy}>
              {busy ? "Saving…" : "Save"}
            </button>
          </form>
        </details>
      )}
    </div>
  );
}
