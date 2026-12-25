"use client";

import Link from "next/link";
import { useEffect, useId, useState, useSyncExternalStore } from "react";
import { Dialog, useModalDialog } from "@/components/Dialog";
import { type PlayerTrack, usePlayer, usePlayerTime } from "@/components/Player";
import { useToastHost } from "@/components/Toast";
import { fmtTime } from "@/lib/format";
import { SEEK_STEP } from "@/lib/media-session";
import { DESK_CARD, DESK_EYE, DESK_LINK, DESK_ROW, DESK_ROW_HOVER, DeskIcon } from "./DeskLook";
import { CONTROL, Cover, KeepHeart, PlayPause, trackHref, VolumeControl } from "./PlayerBars";
import { PlayerActions } from "./PlayerExpandedActions";
import { playerExpanded, setPlayerExpanded, subscribePlayerExpanded } from "./playerExpandedStore";

const close = () => setPlayerExpanded(false);

/** A track that has waited this long for audio gets a line about the connection. */
const SLOW_MS = 8000;

/** What the top label says: the callout it was started from (its list mixes every answer), else where the track sits. */
const sourceLabel = (t: PlayerTrack) =>
  t.src ? "Playing from Projects" : t.from ? `Playing from ${t.from}` : t.decision === "kept" ? "Playing from Kept" : t.decision === "passed" ? "Playing from Not for me" : t.decision === null ? "Playing from Queue" : "Now playing";

const SIDE = "relative grid size-14 shrink-0 place-items-center rounded-full text-bone transition-colors hover:bg-ink-4 disabled:opacity-35 disabled:hover:bg-transparent";

/** Back or forward ten seconds, the same step as the arrow keys. */
function JumpButton({ back = false }: { back?: boolean }) {
  const { seekBy } = usePlayer();
  return (
    <button type="button" onClick={() => seekBy(back ? -SEEK_STEP : SEEK_STEP)} aria-label={`${back ? "Back" : "Forward"} ${SEEK_STEP} seconds`} className={SIDE}>
      <DeskIcon name={back ? "jumpBack" : "jumpOn"} className="size-8" />
      <span aria-hidden className="absolute text-[9px] font-bold leading-none tnum">
        {SEEK_STEP}
      </span>
    </button>
  );
}

/** The position: a slider with the time played under its left end and the time left under its right. */
function Position({ length }: { length: number }) {
  const { seek } = usePlayer();
  const time = Math.min(usePlayerTime(), length || 0);
  return (
    <div>
      <input
        type="range"
        min={0}
        max={Math.max(1, Math.round(length))}
        step={1}
        value={Math.round(time)}
        disabled={!length}
        onChange={(e) => length && seek(Number(e.target.value) / length)}
        aria-label="Position"
        aria-valuetext={`${fmtTime(time)} of ${fmtTime(length)}`}
        className="h-11 w-full cursor-pointer"
      />
      <p className="flex justify-between font-mono text-[13px] text-mute tnum">
        <span>{fmtTime(time)}</span>
        <span>-{fmtTime(Math.max(0, length - time))}</span>
      </p>
    </div>
  );
}

/** What went wrong, if anything: the track won't play, or its audio is taking long to arrive. */
function PlayState({ track }: { track: PlayerTrack }) {
  const { playing, buffering, failures, toggle } = usePlayer();
  const [seen, setSeen] = useState(failures);
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!buffering) return;
    const t = setTimeout(() => setSlow(true), SLOW_MS);
    return () => {
      clearTimeout(t);
      setSlow(false);
    };
  }, [buffering]);
  return (
    <div role="status" className="text-center text-[15px]">
      {failures > seen && !playing ? (
        <p className="flex flex-wrap items-center justify-center gap-x-3">
          Couldn&apos;t play this track.
          <button
            type="button"
            onClick={() => {
              setSeen(failures);
              toggle();
            }}
            aria-label={`Try again: ${track.title}`}
            className={DESK_LINK}
          >
            Try again
          </button>
        </p>
      ) : slow ? (
        <p className="text-mute">Still loading. Check your connection.</p>
      ) : null}
    </div>
  );
}

/** What plays after this one; a row plays that track. */
function UpNext({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { upNext, play } = usePlayer();
  return (
    <Dialog open={open} onClose={onClose} title="Up next">
      {upNext.length === 0 ? (
        <p className="text-[16px] text-mute">Nothing after this one.</p>
      ) : (
        <ol className={DESK_CARD}>
          {upNext.map((t) => (
            <li key={t.id} className="border-t border-line first:border-t-0">
              <button
                type="button"
                onClick={() => {
                  play(t);
                  onClose();
                }}
                aria-label={`Play ${t.title}`}
                className={`${DESK_ROW} ${DESK_ROW_HOVER}`}
              >
                <Cover src={t.cover} lazy className="size-10 shrink-0 rounded-md" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{t.title}</span>
                  {t.artist && <span className="block truncate text-[14px] text-mute">{t.artist}</span>}
                </span>
                {!!t.duration && <span className="shrink-0 font-mono text-[13px] text-mute tnum">{fmtTime(t.duration)}</span>}
              </button>
            </li>
          ))}
        </ol>
      )}
    </Dialog>
  );
}

/**
 * The full player (new design, 19 Dec): the whole window on every size, one column down the middle. Opened from the
 * cover and title of any player bar. The same modal behaviour as every pop-up (components/Dialog): focus stays inside
 * and goes back to what opened it, Escape and the arrow shut it. It plays what the bar plays: nothing in here loads
 * anything. A waiting track has ten seconds back and forward with Not for me and Keep; any other has previous and next.
 */
export function PlayerExpanded() {
  const { current, duration, skip, hasNext, hasPrev } = usePlayer();
  const wanted = useSyncExternalStore(subscribePlayerExpanded, playerExpanded, () => false);
  const [list, setList] = useState(false);
  const open = wanted && !!current;
  const { modalProps } = useModalDialog(open, close);
  const toastHost = useToastHost();
  const titleId = useId();
  // The track went away while open (a sign-out, the list emptied): the flag follows, so it can't reopen by itself.
  useEffect(() => {
    if (wanted && !current) close();
  }, [wanted, current]);
  const waiting = current?.decision === null;

  return (
    <div className="desk-look contents">
      <dialog aria-labelledby={titleId} data-player-expanded className="ft-player" {...modalProps}>
        {current && (
          <div className="h-full overflow-y-auto overscroll-contain">
            <div className="mx-auto flex min-h-full w-full max-w-[440px] flex-col justify-center gap-3.5 pb-[max(2rem,env(safe-area-inset-bottom))] pl-[max(1.5rem,env(safe-area-inset-left))] pr-[max(1.5rem,env(safe-area-inset-right))] pt-[max(0.75rem,env(safe-area-inset-top))]">
              <div className="grid grid-cols-[2.75rem_1fr_2.75rem] items-center">
                <button type="button" onClick={close} aria-label="Close player" className={`${CONTROL} -ml-2.5`}>
                  <DeskIcon name="down" className="size-6" />
                </button>
                <p className={`${DESK_EYE} truncate text-center`}>{sourceLabel(current)}</p>
              </div>
              {/* Keep, Not for me and their Undo messages show here while the player is open: the page behind is covered and
                  inert. The negative margin takes back this row's gap. */}
              {open && <div ref={toastHost} data-player-toasts className="-mb-3.5" />}
              <Cover src={current.cover} data-player-cover className="mx-auto aspect-square w-[min(100%,46dvh)] rounded-xl" />
              <div className="flex items-center gap-2">
                {/* The title opens the track's page, whatever its state (Design, 18 Nov). */}
                <Link href={trackHref(current)} onClick={close} data-open-track className="min-h-11 min-w-0 flex-1 rounded-md">
                  <h2 id={titleId} className="break-words text-[23px] font-bold leading-[1.2] tracking-[-0.02em]">
                    {current.title}
                  </h2>
                  {(current.artist || current.callout) && <span className="block truncate text-mute">{[current.artist, current.callout].filter(Boolean).join(" · ")}</span>}
                </Link>
                {!waiting && current.decision !== undefined && <KeepHeart track={current} />}
              </div>
              <Position length={duration || current.duration || 0} />
              <div role="group" aria-label="Playback" className="flex items-center justify-center gap-6">
                {waiting ? (
                  <JumpButton back />
                ) : (
                  <button type="button" onClick={() => skip(-1)} disabled={!hasPrev} aria-label="Previous track" className={SIDE}>
                    <DeskIcon name="prev" className="size-7" />
                  </button>
                )}
                <PlayPause autoFocus className="grid size-[72px] shrink-0 place-items-center rounded-full bg-(--desk-pri) text-(--desk-on-pri)" icon="size-[30px]" />
                {waiting ? (
                  <JumpButton />
                ) : (
                  <button type="button" onClick={() => skip(1)} disabled={!hasNext} aria-label="Next track" className={SIDE}>
                    <DeskIcon name="next" className="size-7" />
                  </button>
                )}
              </div>
              <PlayState key={`state-${current.id}`} track={current} />
              {waiting && <PlayerActions key={current.id} track={current} />}
              <div className="flex items-center justify-center gap-4">
                <button type="button" onClick={() => setList(true)} aria-haspopup="dialog" className={DESK_LINK}>
                  Up next
                </button>
                <span className="max-lg:hidden">
                  <VolumeControl />
                </span>
              </div>
            </div>
          </div>
        )}
      </dialog>
      <UpNext open={open && list} onClose={() => setList(false)} />
    </div>
  );
}
