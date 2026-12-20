"use client";

import { fmtTime } from "@/lib/format";
import { DESK_CARD, DESK_EYE, DESK_ICON_BUTTON, DESK_PRIMARY, DESK_SECONDARY, deskInitials, DeskIcon, type DeskIconName } from "../DeskLook";
import { bigCover, keepsWords, type QueueRow } from "./queueRow";
import type { SheetKind } from "./TrackSheets";

const ROUND = "flex min-w-16 flex-col items-center gap-1.5 text-[12px] text-mute transition-colors hover:text-bone [&>i]:grid [&>i]:size-[46px] [&>i]:place-items-center [&>i]:rounded-full [&>i]:bg-(--desk-sec) [&>i]:text-bone";

function Key({ children }: { children: string }) {
  return (
    <kbd aria-hidden className="font-mono text-[11px] opacity-60">
      {children}
    </kbd>
  );
}

type Props = { row: QueueRow; playing: boolean; onToggle: () => void; onDecide: (d: "kept" | "passed") => void; onSheet: (s: SheetKind) => void; onDownload: () => void; onClose: () => void };

/** Beside the laptop's list while one of its tracks is in the player: what it is, the decision, and what its sender wrote. */
export function PlayingPanel({ row: r, playing, onToggle, onDecide, onSheet, onDownload, onClose }: Props) {
  const waiting = !r.decision;
  const round = (icon: DeskIconName, label: string) => (
    <>
      <i>
        <DeskIcon name={icon} />
      </i>
      {label}
    </>
  );
  return (
    <aside data-playing-panel aria-label="Playing" className={`${DESK_CARD} sticky top-3 flex max-h-[calc(100dvh-7.5rem)] flex-col gap-3 self-start overflow-y-auto p-4 max-lg:hidden`}>
      <div className="flex items-center justify-between">
        <p className={DESK_EYE}>
          <span aria-hidden className="text-lime">
            ●
          </span>{" "}
          {playing ? "Playing" : "Paused"}
        </p>
        <button type="button" onClick={onClose} aria-label="Close" className={`${DESK_ICON_BUTTON} -m-2.5`}>
          <DeskIcon name="x" className="size-[18px]" />
        </button>
      </div>
      <button type="button" onClick={onToggle} aria-label={`${playing ? "Pause" : "Play"} ${r.title}`} className="relative block aspect-square w-full shrink-0 overflow-hidden rounded-[10px] bg-ink-4">
        {r.cover ? (
          // eslint-disable-next-line @next/next/no-img-element -- our own checked link
          <img src={bigCover(r.cover)} alt="" className="size-full object-cover" />
        ) : (
          <span aria-hidden className="grid size-full place-items-center text-[56px] font-bold text-faint">
            {deskInitials(r.title)}
          </span>
        )}
        <span aria-hidden className="absolute bottom-3 left-3 grid size-[52px] place-items-center rounded-full bg-[#0d0d0db0] text-white">
          <DeskIcon name={playing ? "pause" : "play"} className="size-[22px]" />
        </span>
      </button>
      <div>
        <h2 className="text-[22px] font-bold leading-tight tracking-[-0.02em] [overflow-wrap:anywhere]">{r.title}</h2>
        <p className="mt-0.5 text-[14px] text-mute [overflow-wrap:anywhere]">{[r.artist, r.callout?.name].filter(Boolean).join(" · ")}</p>
        <p className="mt-0.5 font-mono text-[13px] text-mute tnum">{[r.bpm && `${Math.round(r.bpm)} BPM`, r.key, r.duration && fmtTime(r.duration)].filter(Boolean).join(" · ")}</p>
      </div>
      {waiting ? (
        <div role="group" aria-label="Decision" className="flex gap-2">
          <button type="button" onClick={() => onDecide("passed")} aria-keyshortcuts="X" className={`${DESK_SECONDARY} flex-1 gap-1.5! whitespace-nowrap px-1.5!`}>
            <DeskIcon name="x" className="size-[18px]" />
            Not for me <Key>X</Key>
          </button>
          <button type="button" onClick={() => onDecide("kept")} aria-keyshortcuts="K" className={`${DESK_PRIMARY} flex-1 gap-1.5! whitespace-nowrap px-1.5!`}>
            <DeskIcon name="check" className="size-[18px]" />
            Keep <Key>K</Key>
          </button>
        </div>
      ) : (
        <p className="text-[14px] text-mute">
          {r.decision === "kept" ? "Kept" : "Not for me"}
          {r.mine ? " by you" : ""}
        </p>
      )}
      <p className="text-[13px] text-mute">
        {r.okToPlay ? "OK to play" : "Evaluation only: ask before playing it out"} · {keepsWords(r.decision, r.daysLeft)}
      </p>
      {r.duplicateOf && (
        <button type="button" onClick={() => onSheet("details")} className="flex min-h-11 items-center self-start text-[14px] font-semibold text-danger underline underline-offset-4">
          Possible duplicate · Compare
        </button>
      )}
      <div className="flex justify-between">
        {r.canReply !== false && (
          <button type="button" onClick={() => onSheet("reply")} aria-keyshortcuts="R" className={ROUND}>
            {round("reply", "Reply")}
          </button>
        )}
        <a href={`/api/tracks/${r.id}/download`} download onClick={onDownload} className={ROUND}>
          {round("dl", "Download")}
        </a>
        <button type="button" onClick={() => onSheet("details")} aria-haspopup="dialog" className={ROUND}>
          {round("info", "More")}
        </button>
      </div>
      <div className="border-t border-line pt-3 text-[14px]">
        <p className="text-[13px] font-semibold text-mute [overflow-wrap:anywhere]">
          {r.canReply === false ? r.sender : `From ${r.sender} · ${r.senderVerified ? "Verified email" : "Unverified email"}`}
        </p>
        {r.message && <p className="mt-1 whitespace-pre-wrap leading-relaxed [overflow-wrap:anywhere]">{r.message}</p>}
      </div>
    </aside>
  );
}
