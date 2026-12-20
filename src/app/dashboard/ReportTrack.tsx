"use client";

import { useId, useState, useTransition } from "react";
import { DIALOG_MAIN, DIALOG_QUIET } from "@/components/Dialog";
import type { ReportState } from "./actions/report";
import { DESK_CARD, DESK_ROW } from "./DeskLook";

const REASONS = [
  { value: "abuse", label: "Abusive, hateful or harmful" },
  { value: "impersonation", label: "Pretending to be someone else" },
  { value: "copyright", label: "Not theirs to send (copyright)" },
  { value: "other", label: "Something else" },
] as const;

type Props = {
  action: (state: ReportState, form: FormData) => Promise<ReportState>;
  senderName: string;
  canBlock: boolean;
};

/**
 * Report a track to the FloorTest team (App Store Review 1.2). On the full review it opens in place under the track's
 * buttons; the Queue shows the form alone in a small window (TrackSheets.tsx).
 */
export function ReportTrack(props: Props) {
  const [open, setOpen] = useState(false);
  if (!open)
    return (
      <button type="button" data-more="report" className="btn btn-sm text-mute hover:text-bone" onClick={() => setOpen(true)}>
        Report
      </button>
    );
  return (
    <div className="mt-2 w-full rounded-xl border border-line bg-well p-3 text-left">
      <h3 className="mb-2 text-[15px] font-semibold text-bone">Report this track</h3>
      <ReportForm {...props} onCancel={() => setOpen(false)} />
    </div>
  );
}

/** The report itself: the reasons, a note, and for admins and owners, blocking the sender in the same step. */
export function ReportForm({ action, senderName, canBlock, onCancel }: Props & { onCancel?: () => void }) {
  const noteId = useId();
  const [state, setState] = useState<ReportState>(undefined);
  const [pending, start] = useTransition();

  if (state?.ok)
    return (
      <p role="status" className="text-[15px] text-bone">
        Reported. The FloorTest team will look at it{state.blocked ? `, and ${senderName} is blocked from sending to you` : ""}.
      </p>
    );

  return (
    <form
      method="post"
      className="flex flex-col gap-4 text-left"
      // A plain submit, not a form action: React clears a form after its action, and a refused report keeps its note.
      onSubmit={(e) => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        start(async () => setState(await action(undefined, form).catch(() => ({ error: "That didn't go through. Check your connection and try again." }))));
      }}
    >
      <fieldset aria-label="Report this track" className={DESK_CARD}>
        {REASONS.map((r, i) => (
          <label key={r.value} className={DESK_ROW}>
            <input type="radio" name="reason" value={r.value} required defaultChecked={i === 0} className="size-5 shrink-0 accent-bone" />
            {r.label}
          </label>
        ))}
      </fieldset>
      <div>
        <label className="mb-1.5 block text-[14px] font-semibold text-mute" htmlFor={noteId}>
          Anything we should know (optional)
        </label>
        <textarea id={noteId} name="note" maxLength={2000} className="min-h-20 w-full resize-y rounded-[10px] border border-field bg-card px-3 py-2.5 text-[16px] text-bone" />
      </div>
      {canBlock && (
        <label className="flex min-h-11 items-center gap-3.5 px-4 text-[16px] text-bone">
          <input type="checkbox" name="block" className="size-5 shrink-0 accent-bone" />
          <span className="min-w-0 [overflow-wrap:anywhere]">Also block {senderName}</span>
        </label>
      )}
      {state?.error && (
        <p role="alert" className="text-[14px] text-danger">
          {state.error}
        </p>
      )}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        {onCancel && (
          <button type="button" className={DIALOG_QUIET} onClick={onCancel}>
            Cancel
          </button>
        )}
        <button className={DIALOG_MAIN} disabled={pending}>
          {pending ? "Sending…" : "Send report"}
        </button>
      </div>
    </form>
  );
}
