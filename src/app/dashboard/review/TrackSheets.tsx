"use client";

import Link from "next/link";
import { useId, useTransition } from "react";
import { ConfirmDialog, Dialog, DIALOG_MAIN, DIALOG_QUIET } from "@/components/Dialog";
import { useToast } from "@/components/Toast";
import { ProfileLinks } from "@/components/ProfileLinks";
import { toPlayer } from "@/lib/player-track";
import { addNote, moveTrack, playedOut, replyToSender } from "../actions/review";
import { batchTracks } from "../actions/batch";
import { reportTrack } from "../actions/report";
import { DESK_CARD, DESK_LINK, DESK_ROW, DESK_ROW_HOVER, DeskCover, DeskIcon } from "../DeskLook";
import { PrepDialog } from "../PrepBox";
import { ReportForm } from "../ReportTrack";
import { ReplyPanel } from "./ReplyCard";
import { keepsWords, type QueueCan, type QueueRow } from "./queueRow";
import { fullReview, type TrackAction } from "./trackItems";

export type SheetKind = Extract<TrackAction, "note" | "reply" | "playedOut" | "prep" | "move" | "details" | "report" | "delete">;
export type CalloutChoice = { id: number; name: string; cover: string | null };

type Props = {
  row: QueueRow;
  open: SheetKind | null;
  onClose: () => void;
  can: QueueCan;
  callouts: CalloutChoice[];
};

/**
 * The small windows behind the ··· menu and the playing panel, for one track. They stay on the page while closed so
 * each can fade out and hand focus back; the list draws a fresh set for another track (its key is the track).
 */
export function TrackSheets({ row: r, open, onClose, can, callouts }: Props) {
  const toast = useToast();
  return (
    <>
      {r.canReply !== false && <ReplyPanel open={open === "reply"} onClose={onClose} senderName={r.sender} onReply={replyToSender.bind(null, r.senderId, r.id)} />}
      <NoteSheet row={r} open={open === "note"} onClose={onClose} />
      <MoveSheet row={r} open={open === "move"} onClose={onClose} callouts={callouts} />
      <PrepDialog open={open === "prep"} onClose={onClose} track={toPlayer(r)} energy={r.energy} cues={r.cues} />
      <Dialog open={open === "report"} onClose={onClose} title="Report this track" description={r.title}>
        {open === "report" && <ReportForm action={reportTrack.bind(null, r.id)} senderName={r.sender} canBlock={can.manage && r.canReply !== false} />}
      </Dialog>
      <DetailsSheet row={r} open={open === "details"} onClose={onClose} />
      <ConfirmDialog
        open={open === "playedOut"}
        onClose={onClose}
        title="Mark as played out?"
        body="We'll email the sender of this track that you played it. This can't be undone."
        confirmLabel="Mark played out"
        onConfirm={async () => {
          const told = await playedOut(r.id, "");
          toast.show(told ? { message: `${r.sender} will hear their track was played out`, tone: "done" } : { message: "Nothing was sent.", tone: "error" });
        }}
      />
      <ConfirmDialog
        open={open === "delete"}
        onClose={onClose}
        danger
        title="Delete this file now?"
        body="It's removed for good and its slot comes back. The sender's history stays on this desk."
        confirmLabel="Delete file"
        onConfirm={async () => {
          const done = await batchTracks([r.id], { type: "delete", confirm: "delete" });
          toast.show(done.error ? { message: done.error, tone: "error" } : { message: `${r.title} deleted`, tone: "done" });
        }}
      />
    </>
  );
}

function NoteSheet({ row: r, open, onClose }: { row: QueueRow; open: boolean; onClose: () => void }) {
  const toast = useToast();
  const [busy, start] = useTransition();
  const form = useId();
  return (
    <Dialog
      open={open}
      onClose={onClose}
      busy={busy}
      title="Add a note"
      description="Only your desk sees this."
      actions={
        <button form={form} className={DIALOG_MAIN} disabled={busy}>
          {busy ? "Saving…" : "Save"}
        </button>
      }
    >
      <form
        method="post"
        id={form}
        onSubmit={(e) => {
          e.preventDefault();
          const el = e.currentTarget;
          start(async () => {
            try {
              // Refused: the window stays open with the words still in it.
              if (!(await addNote(r.senderId, r.id, new FormData(el)))) return void toast.show({ message: `Couldn't save that for “${r.title}”. Nothing changed. Try again.`, tone: "error" });
              el.reset();
              onClose();
              toast.show({ message: "Note saved", tone: "done" });
            } catch {
              toast.show({ message: "That didn't go through, so nothing changed. Check your connection and try again.", tone: "error" });
            }
          });
        }}
      >
        <textarea name="body" required maxLength={4000} data-autofocus aria-label="Add a note" className="min-h-28 w-full resize-y rounded-[10px] border border-field bg-card px-3 py-2.5 text-[16px] text-bone" />
      </form>
    </Dialog>
  );
}

function MoveSheet({ row: r, open, onClose, callouts }: { row: QueueRow; open: boolean; onClose: () => void; callouts: CalloutChoice[] }) {
  const toast = useToast();
  const [busy, start] = useTransition();
  const move = (c: CalloutChoice) =>
    start(async () => {
      const form = new FormData();
      form.set("collection", String(c.id));
      try {
        const moved = await moveTrack(r.id, form);
        onClose();
        toast.show(moved ? { message: `Moved ${r.title} to ${c.name}`, tone: "done" } : { message: `Couldn't save that for “${r.title}”. Nothing changed. Try again.`, tone: "error" });
      } catch {
        toast.show({ message: "That didn't go through, so nothing changed. Check your connection and try again.", tone: "error" });
      }
    });
  return (
    <Dialog open={open} onClose={onClose} busy={busy} title="Move to callout">
      <CalloutList callouts={callouts.filter((c) => c.id !== r.callout?.id)} busy={busy} onPick={move} />
    </Dialog>
  );
}

/** The callouts a track, or several, can move to. */
export function CalloutList({ callouts, busy, onPick }: { callouts: CalloutChoice[]; busy: boolean; onPick: (c: CalloutChoice) => void }) {
  return (
    <div className={DESK_CARD}>
      {callouts.map((c) => (
        <button key={c.id} type="button" disabled={busy} onClick={() => onPick(c)} className={`${DESK_ROW} ${DESK_ROW_HOVER} disabled:opacity-45`}>
          <DeskCover src={c.cover} name={c.name} className="size-[34px] rounded-lg text-[11px]" />
          <span className="min-w-0 flex-1 break-words">{c.name}</span>
        </button>
      ))}
    </div>
  );
}

function DetailsSheet({ row: r, open, onClose }: { row: QueueRow; open: boolean; onClose: () => void }) {
  const facts: [string, string][] = [
    ...(r.facts ?? []),
    ["Play", r.okToPlay ? "OK to play" : "Evaluation only"],
    ["Kept until", r.decision === "kept" ? "You delete it" : keepsWords(r.decision, r.daysLeft)],
  ];
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Details"
      actions={
        <Link href={fullReview(r.id)} className={DIALOG_QUIET}>
          Open full review
        </Link>
      }
    >
      <h3 className="text-[20px] font-bold leading-tight [overflow-wrap:anywhere]">{r.title}</h3>
      <p className="mt-1 text-[15px] text-mute [overflow-wrap:anywhere]">{r.artist}</p>
      {r.duplicateOf && (
        <p className="mt-3 flex items-center gap-2 text-[14px] text-danger">
          <DeskIcon name="info" className="size-[18px]" />
          <span className="flex-1">Possible duplicate</span>
          <Link href={fullReview(r.duplicateOf)} className={DESK_LINK}>
            Compare
          </Link>
        </p>
      )}
      <dl className="mt-3 divide-y divide-line border-y border-line text-[14px]">
        {facts.map(([label, value]) => (
          <div key={label} className="flex items-baseline justify-between gap-4 py-2.5">
            <dt className="shrink-0 text-mute">{label}</dt>
            <dd className="min-w-0 text-right text-bone [overflow-wrap:anywhere]">{value}</dd>
          </div>
        ))}
      </dl>
      {r.message ? (
        <section className="mt-4">
          <h4 className="text-[13px] font-semibold text-mute">Message from {r.sender}</h4>
          <p className="mt-1 whitespace-pre-wrap text-[15px] leading-relaxed [overflow-wrap:anywhere]">{r.message}</p>
        </section>
      ) : (
        <p className="mt-4 text-[14px] text-mute">No message with this track.</p>
      )}
      {!!r.senderLinks?.length && (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <ProfileLinks links={r.senderLinks} size={20} />
          <span className="text-[13px] text-mute">Links not verified</span>
        </div>
      )}
      {r.history.length > 0 && (
        <section className="mt-4">
          <h4 className="text-[13px] font-semibold text-mute">History</h4>
          <dl className="mt-1 text-[14px]">
            {r.history.map(([what, day]) => (
              <div key={what} className="flex justify-between gap-4 py-1.5">
                <dt>{what}</dt>
                <dd className="text-mute tnum">{day}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}
      {r.canReply !== false && (
        <Link href={`/dashboard/contacts/${r.senderId}`} className={`mt-2 ${DESK_LINK}`}>
          Everything from {r.sender}
        </Link>
      )}
    </Dialog>
  );
}
