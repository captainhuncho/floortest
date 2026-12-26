"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { Dialog, useModalDialog } from "@/components/Dialog";
import { PlayerClock, type PlayerTrack, PlayerWaveform, usePlayer, usePlayerTime } from "@/components/Player";
import { useToastHost } from "@/components/Toast";
import type { WaveDrag } from "@/components/Waveform";
import { fmtTime } from "@/lib/format";
import { SEEK_STEP } from "@/lib/media-session";
import { DESK_CARD, DESK_EYE, DESK_LINK, DESK_OUTLINE, DESK_ROW, DESK_ROW_HOVER, DeskIcon } from "./DeskLook";
import { CONTROL, Cover, KeepHeart, PlayPause, trackHref } from "./PlayerBars";
import { PlayerActions } from "./PlayerExpandedActions";
import { bigCover } from "./review/queueRow";
import { playerExpanded, setPlayerExpanded, subscribePlayerExpanded } from "./playerExpandedStore";
import { VolumeSlide } from "./VolumeSlide";

const close = () => setPlayerExpanded(false);

/** A track that has waited this long for audio gets a line about the connection. */
const SLOW_MS = 8000;

/** What the top label says: the callout it was started from (its list mixes every answer), else where the track sits. */
const sourceLabel = (t: PlayerTrack) =>
  t.src ? "Playing from Projects" : t.from ? `Playing from ${t.from}` : t.decision === "kept" ? "Playing from Kept" : t.decision === "passed" ? "Playing from Not for me" : t.decision === null ? "Playing from Queue" : "Now playing";

/** Laptops get the card; under this the player is the whole window. The same width as globals.css .ft-player. */
const LAPTOP = "(min-width: 64rem)";
const onLaptopChange = (changed: () => void) => {
  const m = window.matchMedia(LAPTOP);
  m.addEventListener("change", changed);
  return () => m.removeEventListener("change", changed);
};
const useLaptop = () => useSyncExternalStore(onLaptopChange, () => window.matchMedia(LAPTOP).matches, () => false);

const ROUND = "relative grid shrink-0 place-items-center rounded-full text-bone transition-colors hover:bg-ink-4 disabled:opacity-35 disabled:hover:bg-transparent";
const SIDE = `${ROUND} size-14`;

/** Back or forward ten seconds, the same step as the arrow keys. */
function JumpButton({ back = false, className = SIDE }: { back?: boolean; className?: string }) {
  const { seekBy } = usePlayer();
  return (
    <button type="button" onClick={() => seekBy(back ? -SEEK_STEP : SEEK_STEP)} aria-label={`${back ? "Back" : "Forward"} ${SEEK_STEP} seconds`} className={className}>
      <DeskIcon name={back ? "jumpBack" : "jumpOn"} className="size-8" />
      <span aria-hidden className="absolute text-[9px] font-bold leading-none tnum">
        {SEEK_STEP}
      </span>
    </button>
  );
}

/**
 * The position: a slider with the time played under its left end and the time left under its right. Dragged, the thumb and
 * the times follow the finger and the sound moves once, on release (the browser's own "change", which each arrow key
 * sends too). A drag that outlives its track never moves the next one.
 */
function Position({ length, trackId }: { length: number; trackId: number }) {
  const { seek } = usePlayer();
  const input = useRef<HTMLInputElement>(null);
  const holding = useRef<number | null>(null);
  const [drag, setDrag] = useState<{ at: number; trackId: number } | null>(null);
  const played = Math.min(usePlayerTime(), length || 0);
  const time = drag?.trackId === trackId ? drag.at : played;
  const letGo = () => {
    holding.current = null;
    setDrag(null);
  };
  useEffect(() => {
    const el = input.current;
    if (!el) return;
    const onRelease = () => {
      if (length && (holding.current ?? trackId) === trackId) seek(Number(el.value) / length);
      holding.current = null;
      setDrag(null);
    };
    el.addEventListener("change", onRelease);
    return () => el.removeEventListener("change", onRelease);
  }, [length, trackId, seek]);
  return (
    <div>
      <input
        ref={input}
        type="range"
        min={0}
        max={Math.max(1, Math.round(length))}
        step={1}
        value={Math.round(time)}
        disabled={!length}
        onChange={(e) => {
          holding.current ??= trackId;
          if (holding.current === trackId) setDrag({ at: Number(e.target.value), trackId });
        }}
        // Dragged back to where it began, the browser sends no "change": let go all the same, just after it would have come.
        onPointerUp={() => setTimeout(letGo)}
        onPointerCancel={letGo}
        onBlur={letGo}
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
  const { status, buffering, toggle } = usePlayer();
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
      {status === "failed" || status === "gone" ? (
        <p className="flex flex-wrap items-center justify-center gap-x-3">
          Couldn&apos;t play this track.
          <button
            type="button"
            onClick={toggle}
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

/** Waiting and kept tracks are counted in Up next ("3 more waiting"); anything else has no count. */
const bucket = (t: PlayerTrack) => (t.decision === "kept" ? "kept" : t.decision === null ? "waiting" : null);

/** The laptop card's wave with the time over it. Dragged, the time follows the marker, as in the iPhone app. */
function WaveWithTime({ track, length }: { track: PlayerTrack; length: number }) {
  const { seek } = usePlayer();
  const [drag, setDrag] = useState<WaveDrag | null>(null);
  return (
    <>
      <p className="flex items-baseline justify-center gap-2.5 tnum">
        <PlayerClock className="text-[28px] font-bold leading-none" at={drag?.trackId === track.id ? drag.at * length : undefined} />
        <span className="text-[18px] leading-none text-mute">{fmtTime(length)}</span>
      </p>
      <PlayerWaveform on trackId={track.id} onDrag={setDrag} length={length} peaks={track.peaks} onSeek={seek} height={150} label={`Seek ${track.title}`} className="shrink-0 [@media(max-height:600px)]:h-20!" />
    </>
  );
}

/**
 * Laptops (owner, 16 to 18 Nov; back on 25 Dec in the new colours): the wave with the time over it, the title, previous,
 * play and next close together, the track's actions, ten seconds back and forward with the volume, and Up next beside
 * them. The left side scrolls if a window is too short for it.
 */
function LaptopPlayer({ track, titleId, toastHost }: { track: PlayerTrack; titleId: string; toastHost: React.Ref<HTMLDivElement> | null }) {
  const { duration, skip, hasNext, hasPrev, upNext, play } = usePlayer();
  const d = duration || track.duration || 0;
  const kind = bucket(track);
  const more = kind ? upNext.filter((t) => bucket(t) === kind).length : 0;
  const under = [track.artist, track.callout].filter(Boolean).join(" · ");
  return (
    <div className="flex h-full flex-col">
      <div className="grid shrink-0 grid-cols-[2.75rem_1fr_2.75rem] items-center px-2 pt-2.5">
        <button type="button" onClick={close} aria-label="Close player" className={CONTROL}>
          <DeskIcon name="x" />
        </button>
        <p className={`${DESK_EYE} truncate text-center`}>{sourceLabel(track)}</p>
      </div>
      {toastHost && <div ref={toastHost} data-player-toasts />}
      <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_240px] gap-5 px-5 pb-[22px] pt-2.5">
        <div data-player-main className="overflow-y-auto overscroll-contain px-1.5">
          <div className="flex min-h-full flex-col justify-center gap-3.5">
            <WaveWithTime track={track} length={d} />
            <div className="flex items-center gap-2.5">
              <Cover src={track.cover} data-player-cover className="size-11 shrink-0 rounded-[10px]" />
              {/* The title opens the track's page, whatever its state (Design, 18 Nov). */}
              <Link href={trackHref(track)} onClick={close} data-open-track className="flex min-h-11 min-w-0 flex-1 flex-col justify-center rounded-md">
                <h2 id={titleId} className="break-words text-[18px] font-bold leading-6">
                  {track.title}
                </h2>
                {under && <span className="block truncate text-[14px] leading-5 text-mute">{under}</span>}
              </Link>
              {track.decision !== undefined && <KeepHeart track={track} />}
            </div>
            <div role="group" aria-label="Playback" className="flex items-center justify-center gap-6">
              <button type="button" onClick={() => skip(-1)} disabled={!hasPrev} aria-label="Previous track" className={`${ROUND} size-12`}>
                <DeskIcon name="prev" className="size-6" />
              </button>
              <PlayPause filled autoFocus className="grid size-14 shrink-0 place-items-center rounded-full bg-(--desk-pri) text-(--desk-on-pri)" icon="size-6" />
              <button type="button" onClick={() => skip(1)} disabled={!hasNext} aria-label="Next track" className={`${ROUND} size-12`}>
                <DeskIcon name="next" className="size-6" />
              </button>
            </div>
            <div>
              <PlayState key={`state-${track.id}`} track={track} />
              {track.decision === null ? (
                <PlayerActions key={track.id} track={track} />
              ) : (
                <Link href={trackHref(track)} onClick={close} className={`${DESK_OUTLINE} w-full`}>
                  {track.src ? "Open in Projects" : "Open track"}
                </Link>
              )}
            </div>
            <div role="group" aria-label="More playback" className="flex items-center gap-1">
              <JumpButton back className={`${ROUND} size-11`} />
              <JumpButton className={`${ROUND} size-11`} />
              {/* A fresh one each time the player opens: a slider left out when it closed isn't still out. */}
              <VolumeSlide key={toastHost ? "open" : "shut"} />
            </div>
          </div>
        </div>

        <section aria-label="Up next" className="overflow-y-auto overscroll-contain border-l border-line pl-[18px]">
          <div className="flex items-center justify-between py-2">
            <h3 className={DESK_EYE}>Up next</h3>
            {more > 0 && (
              <span className="text-[12px] text-mute tnum">
                {more} more {kind}
              </span>
            )}
          </div>
          {upNext.length === 0 ? (
            <p className="text-[14px] text-mute">Nothing after this one.</p>
          ) : (
            <ol>
              {upNext.map((t) => (
                <li key={t.id}>
                  <button type="button" onClick={() => play(t)} aria-label={`Play ${t.title}`} className="flex min-h-14 w-full items-center gap-2.5 rounded-[11px] px-1.5 py-1.5 text-left transition-colors hover:bg-ink-4 focus-visible:-outline-offset-2">
                    <Cover src={t.cover} lazy className="size-10 shrink-0 rounded-lg" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[14px] font-medium leading-5">{t.title}</span>
                      {t.artist && <span className="block truncate text-[12px] leading-4 text-mute">{t.artist}</span>}
                    </span>
                    {!!t.duration && <span className="shrink-0 text-[12px] text-mute tnum">{fmtTime(t.duration)}</span>}
                  </button>
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>
    </div>
  );
}

/**
 * The full player: a card over the dimmed page on laptops (LaptopPlayer); on phones and tablets (new design, 19 Dec) the
 * whole window, one column down the middle. Opened from the cover and title of any player bar. The same modal behaviour as every pop-up (components/Dialog): focus stays inside
 * and goes back to what opened it, Escape and the arrow shut it. It plays what the bar plays: nothing in here loads
 * anything. A waiting track has ten seconds back and forward with Not for me and Keep; any other has previous and next.
 */
export function PlayerExpanded() {
  const { current, duration, skip, hasNext, hasPrev } = usePlayer();
  const wanted = useSyncExternalStore(subscribePlayerExpanded, playerExpanded, () => false);
  const [list, setList] = useState(false);
  const laptop = useLaptop();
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
        {current && laptop && <LaptopPlayer track={current} titleId={titleId} toastHost={open ? toastHost : null} />}
        {current && !laptop && (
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
              {/* The full picture, up to 440px wide here, over the bar's small one while it loads. Lazy: a closed player fetches nothing. */}
              <Cover src={current.cover && bigCover(current.cover)} under={current.cover} lazy data-player-cover className="mx-auto aspect-square w-[min(100%,46dvh)] rounded-xl" />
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
              <Position length={duration || current.duration || 0} trackId={current.id} />
              <div role="group" aria-label="Playback" className="flex items-center justify-center gap-6">
                {waiting ? (
                  <JumpButton back />
                ) : (
                  <button type="button" onClick={() => skip(-1)} disabled={!hasPrev} aria-label="Previous track" className={SIDE}>
                    <DeskIcon name="prev" className="size-7" />
                  </button>
                )}
                <PlayPause filled autoFocus className="grid size-[72px] shrink-0 place-items-center rounded-full bg-(--desk-pri) text-(--desk-on-pri)" icon="size-[30px]" />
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
              </div>
            </div>
          </div>
        )}
      </dialog>
      <UpNext open={open && list && !laptop} onClose={() => setList(false)} />
    </div>
  );
}
