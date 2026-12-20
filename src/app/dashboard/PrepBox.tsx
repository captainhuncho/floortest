"use client";

import { useId, useState, useTransition } from "react";
import { Dialog, DIALOG_MAIN } from "@/components/Dialog";
import { CARD } from "@/components/Kit";
import { usePlayer, usePlayerTime, type PlayerTrack } from "@/components/Player";
import { useToast } from "@/components/Toast";
import { fmtCue, MAX_CUES, type Cue } from "@/lib/cues";
import { savePrep } from "./actions/review";
import { DESK_ICON_BUTTON, DESK_SECONDARY, DeskIcon } from "./DeskLook";

type Props = { track: PlayerTrack; energy: number | null; cues: Cue[] };

/** A kept track's energy 1–5 and labelled cue points, and the saving of both. They go into the Rekordbox export. */
function usePrep({ track, energy: initialEnergy, cues: initialCues }: Props) {
  const toast = useToast();
  const [energy, setEnergy] = useState(initialEnergy);
  const [cues, setCues] = useState(initialCues);
  const [dirty, setDirty] = useState(false);
  const [busy, start] = useTransition();
  const change = (e: number | null, c: Cue[]) => {
    setEnergy(e);
    setCues(c);
    setDirty(true);
  };
  const save = (then?: () => void) =>
    start(async () => {
      try {
        if (!(await savePrep(track.id, energy, cues))) {
          toast.show({ message: `Couldn't save that for “${track.title}”. Nothing changed. Try again.`, tone: "error" });
          return;
        }
        setDirty(false);
        toast.show({ message: "Prep saved. It goes into your crate export." });
        then?.();
      } catch {
        toast.show({ message: "That didn't go through, so nothing changed. Check your connection and try again.", tone: "error" });
      }
    });
  return { track, energy, cues, change, dirty, busy, save };
}
type Prep = ReturnType<typeof usePrep>;

/** Set prep on a kept track's full review. */
export function PrepBox(props: Props) {
  const prep = usePrep(props);
  return (
    <section aria-label="Set prep" className={`${CARD} p-3.5 sm:p-4`}>
      <div className="mb-3 flex min-h-11 items-center justify-between gap-3">
        <h3 className="text-[15px] font-semibold tracking-[-0.015em] text-bone">Set prep</h3>
        {prep.dirty && (
          <button type="button" disabled={prep.busy} onClick={() => prep.save()} className={DIALOG_MAIN}>
            {prep.busy ? "Saving…" : "Save"}
          </button>
        )}
      </div>
      <PrepFields prep={prep} />
    </section>
  );
}

/** The same fields as a small window over the Queue (its ··· menu). */
export function PrepDialog({ open, onClose, ...props }: Props & { open: boolean; onClose: () => void }) {
  const prep = usePrep(props);
  return (
    <Dialog
      open={open}
      onClose={onClose}
      busy={prep.busy}
      title="Energy and cues"
      description={props.track.title}
      actions={
        <button type="button" disabled={prep.busy || !prep.dirty} onClick={() => prep.save(onClose)} className={DIALOG_MAIN}>
          {prep.busy ? "Saving…" : "Save"}
        </button>
      }
    >
      <PrepFields prep={prep} />
    </Dialog>
  );
}

const LABEL = "text-[14px] font-semibold text-mute";

function PrepFields({ prep: { track, energy, cues, change } }: { prep: Prep }) {
  const player = usePlayer();
  const energyLabel = useId();
  const on = player.current?.id === track.id;
  const d = (on && player.duration) || track.duration || 0;

  const addCue = (time: number) => {
    const at = Math.round(time * 10) / 10;
    if (cues.some((c) => Math.abs(c.at - at) < 0.5)) return;
    change(energy, [...cues, { at, label: "" }].sort((a, b) => a.at - b.at).slice(0, MAX_CUES));
  };
  const jump = (at: number) => {
    if (!on) player.play(track);
    if (d) setTimeout(() => player.seek(at / d), on ? 0 : 250);
  };

  return (
    <div className="flex flex-col gap-4">
      <div>
        <p id={energyLabel} className={LABEL}>
          Energy
        </p>
        <div role="group" aria-labelledby={energyLabel} className="mt-2 flex gap-2">
          {[1, 2, 3, 4, 5].map((n) => (
            <button
              key={n}
              type="button"
              aria-pressed={energy === n}
              onClick={() => change(energy === n ? null : n, cues)}
              className="grid size-11 place-items-center rounded-[10px] border border-line text-[15px] font-semibold text-bone transition-colors hover:border-field aria-pressed:border-transparent aria-pressed:bg-(--desk-pri) aria-pressed:text-(--desk-on-pri)"
            >
              {n}
            </button>
          ))}
        </div>
      </div>
      <div>
        <p className={`${LABEL} tnum`}>
          Cues {cues.length}/{MAX_CUES}
        </p>
        {cues.length > 0 && (
          <ul className="mt-2 flex flex-col gap-2">
            {cues.map((c, i) => (
              <li key={c.at} className="flex items-center gap-2">
                <button type="button" onClick={() => jump(c.at)} aria-label={`Jump to ${fmtCue(c.at)}`} className="inline-flex min-h-11 min-w-14 shrink-0 items-center justify-center rounded-[10px] bg-(--desk-sec) px-2 font-mono text-[14px] text-bone tnum hover:opacity-85">
                  {fmtCue(c.at)}
                </button>
                <input
                  value={c.label}
                  maxLength={40}
                  placeholder="Label (drop, break, mix out…)"
                  aria-label={`Label for the cue at ${fmtCue(c.at)}`}
                  onChange={(e) => change(energy, cues.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))}
                  className="min-h-11 min-w-0 flex-1 rounded-[10px] border border-field bg-card px-3 text-[16px] text-bone"
                />
                <button type="button" onClick={() => change(energy, cues.filter((_, j) => j !== i))} aria-label={`Remove the cue at ${fmtCue(c.at)}`} className={DESK_ICON_BUTTON}>
                  <DeskIcon name="x" className="size-[18px]" />
                </button>
              </li>
            ))}
          </ul>
        )}
        {on ? (
          <AddCue disabled={cues.length >= MAX_CUES} onAdd={addCue} />
        ) : (
          <button type="button" onClick={() => player.play(track)} className={`${DESK_SECONDARY} mt-2 w-full`}>
            Play to mark cues
          </button>
        )}
      </div>
    </div>
  );
}

/** "Cue at 1:23": the one part of the fields that follows the playing position, so only it re-renders while playing. */
function AddCue({ disabled, onAdd }: { disabled: boolean; onAdd: (time: number) => void }) {
  const time = usePlayerTime();
  return (
    <button type="button" disabled={disabled} onClick={() => onAdd(time)} className={`${DESK_SECONDARY} mt-2 w-full tnum`}>
      <DeskIcon name="plus" className="size-[18px]" />
      Cue at {fmtCue(time)}
    </button>
  );
}
