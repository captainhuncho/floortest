"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, useTransition } from "react";
import { BufferRing, PlayerClock, PlayerWaveform, usePlayer, usePlayerTime, type PlayerStatus, type PlayerTrack } from "@/components/Player";
import { useToast } from "@/components/Toast";
import { useHeightVar } from "@/components/useHeightVar";
import { useMedia } from "@/components/useMedia";
import { VolumeNote } from "@/components/VolumeNote";
import type { WaveDrag } from "@/components/Waveform";
import { fmtTime } from "@/lib/format";
import { inTurn } from "@/lib/in-turn";
import { useRenderProbe } from "@/lib/render-probe";
import { clearDecision, decideTrack, undoDecision } from "./actions/review";
import { DeskIcon } from "./DeskLook";
import { playerExpanded, setPlayerExpanded } from "./playerExpandedStore";
import { canSetVolume, VolumeSlide } from "./VolumeSlide";

const PLACEHOLDER = "/icons/mini-art.svg";

/**
 * A track's cover in the players: the link the server picked for it (lib/covers.ts playerCover), or the placeholder,
 * which also comes back when the picture won't load (artwork removed since the list was read). The placeholder is square: the corners are the caller's.
 * `under` is a copy already loaded, shown until `src` arrives.
 */
export function Cover({ src, className, lazy = false, under, ...rest }: { src?: string | null; className: string; lazy?: boolean; under?: string | null; "data-player-cover"?: boolean }) {
  const shown = src ?? PLACEHOLDER;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      key={shown}
      src={shown}
      alt=""
      loading={lazy ? "lazy" : undefined}
      decoding="async"
      onError={(e) => {
        if (!e.currentTarget.src.endsWith(PLACEHOLDER)) e.currentTarget.src = PLACEHOLDER;
      }}
      className={`${className} bg-cover object-cover`}
      style={under ? { backgroundImage: `url("${under}")` } : undefined}
      {...rest}
    />
  );
}

/** Where the title leads: the track in the Queue, or Projects for the desk's own music. */
export const trackHref = (t: PlayerTrack) => (t.src ? "/dashboard/projects" : `/dashboard/review?view=queue&s=all&t=${t.id}`);

/** A round 44px control in a player; off at 35%. */
export const CONTROL = "grid size-11 shrink-0 place-items-center rounded-full text-bone transition-colors duration-100 hover:bg-ink-4 disabled:opacity-35 disabled:hover:bg-transparent";

/**
 * Keep, as a heart, for the loaded track. The same server actions as the Queue's Keep (actions/review.ts): the screen
 * changes at once and goes back, with a message, if the server says no. Kept: pressing again takes it out of Kept.
 */
export function KeepHeart({ track }: { track: PlayerTrack }) {
  const { markDecision } = usePlayer();
  const toast = useToast();
  const [busy, start] = useTransition();
  // A second tap before the first answer comes back sends nothing.
  const sending = useRef(false);
  const kept = track.decision === "kept";
  const press = () => {
    if (busy || sending.current) return;
    sending.current = true;
    const before = track.decision ?? null;
    const failed = (back = before) => {
      markDecision(track.id, back);
      toast.show({ message: `Couldn't save that for “${track.title}”. Nothing changed. Try again.`, tone: "error", track: track.id });
    };
    markDecision(track.id, kept ? null : "kept");
    start(async () => {
      try {
        if (kept) {
          if (!(await inTurn(track.id, () => clearDecision(track.id)))) return failed();
          toast.show({
            track: track.id,
            message: `“${track.title}” is back in Needs review`,
            action: {
              label: "Undo",
              run: async () => {
                markDecision(track.id, "kept");
                const undone = !!(await inTurn(track.id, () => decideTrack(track.id, "kept")).catch(() => null));
                if (undone) toast.answered(track.id);
                else failed(null);
                return undone;
              },
            },
          });
          return;
        }
        const token = await inTurn(track.id, () => decideTrack(track.id, "kept"));
        // No token: the desk owner's or an admin's call stands, or this desk is read-only here.
        if (!token) return failed();
        toast.show({
          track: track.id,
          message: `“${track.title}” added to Prepare for set`,
          action: {
            label: "Undo",
            run: async () => {
              markDecision(track.id, token.prev.decision);
              const undone = await inTurn(track.id, () => undoDecision(token)).catch(() => false);
              if (undone) toast.answered(track.id);
              else failed("kept");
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
    <button type="button" data-heart onClick={press} aria-pressed={kept} aria-label={kept ? `Take ${track.title} out of Kept` : `Keep ${track.title}`} className={`${CONTROL} ${kept ? "text-lime" : ""}`}>
      <svg viewBox="0 0 24 24" className="size-5" fill={kept ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden>
        <path d="M12 20.5s-7.5-4.6-7.5-10.1A4.4 4.4 0 0 1 12 7.6a4.4 4.4 0 0 1 7.5 2.8c0 5.5-7.5 10.1-7.5 10.1Z" />
      </svg>
    </button>
  );
}

/** The full player's play or pause: a filled circle, with the ring around it while audio loads. */
export function PlayPause({ className, icon, autoFocus = false }: { className: string; icon: string; autoFocus?: boolean }) {
  const { current, playing, buffering, toggle } = usePlayer();
  if (!current) return null;
  return (
    <button
      type="button"
      data-round-play="filled"
      data-autofocus={autoFocus ? "" : undefined}
      onClick={toggle}
      aria-label={playing ? `Pause ${current.title}` : `Play ${current.title}`}
      aria-busy={buffering || undefined}
      data-buffering={buffering ? "" : undefined}
      className={`relative ${className}`}
    >
      <DeskIcon name={playing ? "pause" : "play"} className={icon} />
      <BufferRing className="-inset-[3px] text-bone" />
    </button>
  );
}

/** How far the track has played: a 2px line along the bottom, inside the round ends. Its own piece, so only it follows the time. */
function ProgressLine({ length, full }: { length: number; full: boolean }) {
  const time = usePlayerTime();
  useRenderProbe("PlayerProgress");
  return (
    <span aria-hidden className="pointer-events-none absolute inset-x-10 bottom-0 h-0.5 overflow-hidden bg-line">
      <span data-player-progress className="block h-full origin-left bg-bone" style={{ transform: `scaleX(${full ? 1 : length ? Math.min(1, time / length) : 0})` }} />
    </span>
  );
}

const SHELL = "pointer-events-auto relative border border-line bg-ink-2 text-bone shadow-(--desk-shadow)";

/** What a screen reader hears after "Open the player"; the two failures are also on the second line. */
const STATE: Record<PlayerStatus, string> = {
  playing: "Playing",
  paused: "Paused",
  loading: "Loading",
  stalled: "Loading",
  ended: "Ended",
  failed: "Couldn't play",
  gone: "Not available",
};

/** Nothing to play: said in words on the artist's line. */
const isBroken = (status: PlayerStatus) => status === "failed" || status === "gone";

const openLabel = (t: PlayerTrack) => `Open the player: ${t.title}${t.artist ? `, ${t.artist}` : ""}`;

/** Opens the full player. Closing it gives focus back to what had it; a swipe, and a click in Safari, leave it elsewhere. */
function openFrom(opener: HTMLButtonElement | null) {
  opener?.focus({ preventScroll: true });
  setPlayerExpanded(true);
}

/** Title and artist in both bars. The second line is always there, so the title stays put when a failure is written in it. */
function TrackLines({ track, status }: { track: PlayerTrack; status: PlayerStatus }) {
  const broken = isBroken(status);
  return (
    <span className="min-w-0 flex-1">
      <span className="block truncate text-[15px] font-semibold leading-5">{track.title}</span>
      <span className={`block min-h-[18px] truncate text-[13px] leading-[18px] ${broken ? "text-danger" : "text-mute"}`}>{broken ? STATE[status] : track.artist}</span>
    </span>
  );
}

/** The state for screen readers: beside the opener's name (`id`), and a failure once as it happens. */
function StateSaid({ id, status }: { id: string; status: PlayerStatus }) {
  return (
    <>
      <span id={id} hidden>
        {STATE[status]}
      </span>
      <span role="status" className="sr-only">
        {isBroken(status) ? STATE[status] : ""}
      </span>
    </>
  );
}

/** A control's 44px, left empty. */
const NoControl = () => <span aria-hidden className="size-11 shrink-0" />;

/** The play button goes away with a track that is gone; its focus moves to the opener. */
function usePlayFocus(gone: boolean, opener: React.RefObject<HTMLButtonElement | null>) {
  const focused = useRef(false);
  useLayoutEffect(() => {
    if (!gone || !focused.current) return;
    focused.current = false;
    opener.current?.focus({ preventScroll: true });
  }, [gone, opener]);
  return (is: boolean) => {
    focused.current = is;
  };
}

/** From 768px the page scrolls in its own column, which the bar lies over but isn't in. Under that this does nothing. */
function scrollPage(e: React.WheelEvent) {
  if (!e.ctrlKey) document.getElementById("main")?.scrollBy({ top: e.deltaMode === WheelEvent.DOM_DELTA_LINE ? e.deltaY * WHEEL_LINE : e.deltaY, behavior: "instant" });
}

type BarPlayProps = {
  track: PlayerTrack;
  status: PlayerStatus;
  onFocusChange: (focused: boolean) => void;
  icon: string;
  /** Where the ring sits while it waits mid-track. */
  ring: string;
  "data-small-play"?: boolean;
  "data-round-play"?: string;
};

/** The bars' play button: play, pause, play again or try again. A ring in its place until the first sound. */
function BarPlay({ track, status, onFocusChange, icon, ring, ...marks }: BarPlayProps) {
  const { toggle } = usePlayer();
  const loading = status === "loading";
  const waiting = loading || status === "stalled";
  const label = loading ? "Loading" : status === "failed" ? "Try again" : `${status === "ended" ? "Replay" : status === "paused" ? "Play" : "Pause"} ${track.title}`;
  const symbol = status === "ended" ? "jumpBack" : status === "failed" ? "jumpOn" : status === "paused" ? "play" : "pause";
  return (
    <button
      type="button"
      {...marks}
      // Not `disabled`: that would drop the focus of someone who has just pressed it.
      aria-disabled={loading || undefined}
      onClick={loading ? undefined : toggle}
      onFocus={() => onFocusChange(true)}
      onBlur={() => onFocusChange(false)}
      aria-label={label}
      aria-busy={waiting || undefined}
      data-buffering={waiting ? "" : undefined}
      className="relative grid size-11 shrink-0 place-items-center rounded-full text-bone transition-colors duration-100 hover:bg-ink-4"
    >
      {!loading && <DeskIcon name={symbol} className={icon} />}
      <BufferRing className={loading ? "inset-[11px]" : ring} />
    </button>
  );
}

/** The small bar's cover: the track's picture, or a music note when it has none or it won't load. */
function SmallCover({ src }: { src?: string | null }) {
  const [broken, setBroken] = useState<string | null>(null);
  if (src && src !== broken)
    // eslint-disable-next-line @next/next/no-img-element
    return <img key={src} src={src} alt="" decoding="async" onError={() => setBroken(src)} data-player-cover className="size-10 shrink-0 rounded-lg object-cover" />;
  return (
    <span data-player-cover className="grid size-10 shrink-0 place-items-center rounded-lg bg-ink-4 text-mute">
      <DeskIcon name="music" />
    </span>
  );
}

/** A finger has to go up this far, and further up than sideways, to open the player. */
const SWIPE_UP = 24;
/** Past this a touch is a swipe, no longer a tap. */
const TAP_SLOP = 10;
/** The click a browser may send after a swipe comes well within this. */
const LATE_CLICK_MS = 500;
/** One notch of a mouse wheel that counts in lines (Firefox), in pixels. */
const WHEEL_LINE = 16;

/**
 * The small bar, like the iPhone app's: cover, title and artist, play or pause, and the line. A tap anywhere but the
 * play button opens the full player; so does a swipe up with a finger. Only a finger that lands on the bar can start
 * one (`touch-none` is on the bar alone), so scrolling the page across it never does.
 */
function SmallBar({ track }: { track: PlayerTrack }) {
  const { duration, status } = usePlayer();
  const opener = useRef<HTMLButtonElement>(null);
  const stateId = useId();
  const touch = useRef<{ id: number; x: number; y: number; opens: boolean; moved: boolean } | null>(null);
  const swipedAt = useRef(-Infinity);
  const gone = status === "gone";
  const onPlayFocus = usePlayFocus(gone, opener);
  const open = () => openFrom(opener.current);

  return (
    <div
      data-small-bar
      className="relative flex touch-none select-none items-center gap-2 px-4 py-[7px]"
      onPointerDown={(e) => {
        // A second finger makes it a pinch: neither opens anything.
        touch.current =
          e.pointerType === "touch" && e.isPrimary
            ? { id: e.pointerId, x: e.clientX, y: e.clientY, opens: !(e.target as Element).closest("[data-small-play]"), moved: false }
            : null;
      }}
      onPointerMove={(e) => {
        const t = touch.current;
        if (t?.id === e.pointerId && Math.hypot(e.clientX - t.x, e.clientY - t.y) > TAP_SLOP) t.moved = true;
      }}
      onPointerUp={(e) => {
        const t = touch.current;
        if (t?.id !== e.pointerId) return;
        touch.current = null;
        const up = t.y - e.clientY;
        const across = Math.abs(e.clientX - t.x);
        if (t.moved || Math.hypot(across, up) > TAP_SLOP) swipedAt.current = e.timeStamp;
        if (t.opens && up >= SWIPE_UP && up > across) open();
      }}
      onPointerCancel={() => {
        touch.current = null;
      }}
      onClickCapture={(e) => {
        if (e.timeStamp - swipedAt.current > LATE_CLICK_MS) return;
        e.preventDefault();
        e.stopPropagation();
      }}
      onWheel={scrollPage}
    >
      <button
        ref={opener}
        type="button"
        data-open-player
        data-small-open
        onClick={open}
        aria-haspopup="dialog"
        aria-label={openLabel(track)}
        aria-describedby={stateId}
        // Its press area is the whole bar; the play button lies over it.
        className="flex min-h-11 min-w-0 flex-1 items-center gap-2 text-left after:absolute after:inset-0 after:rounded-full"
      >
        <SmallCover src={track.cover} />
        <TrackLines track={track} status={status} />
      </button>
      {gone ? <NoControl /> : <BarPlay data-small-play track={track} status={status} onFocusChange={onPlayFocus} icon="size-[22px]" ring="inset-1" />}
      <ProgressLine length={duration || track.duration || 0} full={status === "ended"} />
      <StateSaid id={stateId} status={status} />
    </div>
  );
}

/** Under 768px: the small bar at the bottom, over the phone tabs (BottomPair.tsx). */
export function MiniPlayer() {
  const { current, volume, muted, volumeTouched } = usePlayer();
  if (!current) return null;
  return (
    <div className="relative px-3 pb-2 tab:pb-[max(0.5rem,env(safe-area-inset-bottom))]">
      <section data-mini-player aria-label="Now playing" className={`${SHELL} rounded-full`}>
        <VolumeNote volume={volume} muted={muted} touched={volumeTouched} className="pointer-events-none absolute -top-7 right-2 rounded-md bg-card px-1.5 py-0.5" />
        <SmallBar track={current} />
      </section>
    </div>
  );
}

/** What a press on the wide bar is meant for, when it isn't the bar itself. */
const BAR_CONTROLS = "button, input, [data-bar-wave]";

/** The times beside the wave. Where the volume slider needs the room, a bar under 900px leaves them to the full player. */
const BAR_TIME = "min-w-10 shrink-0 font-mono text-[13px] text-mute tnum";

/**
 * The wide bar, on laptops and iPads: every control, the wave and the times. A click anywhere else on it opens the full
 * player, as on the small bar (owner, 26 Dec). The press has to start and end there: a drag of the wave or the volume
 * that lets go over the bar opens nothing. Rendered in the browser only: there is no bar before a track is loaded.
 */
function FullBar({ track }: { track: PlayerTrack }) {
  const { duration, status, seek, skip, hasNext, hasPrev, listDecides } = usePlayer();
  const [drag, setDrag] = useState<WaveDrag | null>(null);
  const [slider] = useState(canSetVolume);
  const opener = useRef<HTMLButtonElement>(null);
  const press = useRef<{ x: number; y: number } | null>(null);
  const stateId = useId();
  const gone = status === "gone";
  const broken = isBroken(status);
  const onPlayFocus = usePlayFocus(gone, opener);
  const d = duration || track.duration || 0;
  const time = `${BAR_TIME} ${slider ? "hidden @min-[900px]:block" : ""}`;
  const free = (e: React.MouseEvent) => !(e.target as Element).closest(BAR_CONTROLS);
  const open = () => openFrom(opener.current);
  return (
    <div
      data-full-bar
      className="flex cursor-pointer select-none items-center gap-3 px-2 py-[7px]"
      onPointerDown={(e) => {
        press.current = free(e) ? { x: e.clientX, y: e.clientY } : null;
      }}
      onClick={(e) => {
        const from = press.current;
        press.current = null;
        if (!from || !free(e) || Math.hypot(e.clientX - from.x, e.clientY - from.y) > TAP_SLOP) return;
        open();
      }}
      onWheel={scrollPage}
    >
      <button
        ref={opener}
        type="button"
        data-open-player
        onClick={open}
        aria-haspopup="dialog"
        aria-label={openLabel(track)}
        aria-describedby={stateId}
        className="flex min-h-11 w-[200px] shrink-0 cursor-pointer items-center gap-3 rounded-lg text-left"
      >
        <Cover src={track.cover} data-player-cover className="size-11 shrink-0 rounded-lg" />
        <TrackLines track={track} status={status} />
      </button>
      <StateSaid id={stateId} status={status} />
      <span className="flex shrink-0 items-center">
        <button type="button" onClick={() => skip(-1)} disabled={!hasPrev} aria-label="Previous track" className={CONTROL}>
          <DeskIcon name="prev" className="size-[22px]" />
        </button>
        {gone ? (
          <NoControl />
        ) : (
          <BarPlay data-round-play="" track={track} status={status} onFocusChange={onPlayFocus} icon="size-[26px]" ring="-inset-[3px]" />
        )}
        <button type="button" onClick={() => skip(1)} disabled={!hasNext} aria-label="Next track" className={CONTROL}>
          <DeskIcon name="next" className="size-[22px]" />
        </button>
      </span>
      <PlayerClock at={drag?.trackId === track.id ? drag.at * d : undefined} className={`${time} text-right`} />
      <div data-bar-wave className={`min-w-0 flex-1 ${broken ? "cursor-default" : ""}`}>
        {/* 44px to press round the 30px wave, so a click just off it still moves the track. One that can't play is only a picture. */}
        <PlayerWaveform on trackId={track.id} onDrag={setDrag} length={d} peaks={track.peaks} onSeek={broken ? undefined : seek} height={30} className="box-content py-[7px]" label={broken ? undefined : `Seek ${track.title}`} />
      </div>
      <span className={time}>{fmtTime(d)}</span>
      {/* In a list where only some tracks can be kept, the others leave its space empty, so the wave stays as wide. */}
      {track.decision !== undefined ? <KeepHeart track={track} /> : listDecides && <NoControl />}
      <VolumeSlide />
    </div>
  );
}

/** Laptops and iPads. A phone on its side is wide enough too, so the height decides. */
const WIDE_BAR = "(min-width: 48rem) and (min-height: 500px)";

/** From 768px: the bar sits inside the page column, never across the menu. The wide one, or the small one in a window under 500px high. */
export function PlayerBar() {
  const { current, failures, status, volume, muted, volumeTouched } = usePlayer();
  const wide = useMedia(WIDE_BAR);
  const tall = useHeightVar("--player-h");
  useRenderProbe("PlayerBar");
  const toast = useToast();
  useEffect(() => {
    if (!failures) return;
    // The full player says it itself, beside Try again. The bars say "Not available" for a track that is gone, where
    // checking the connection would be wrong.
    if (!playerExpanded() && status !== "gone") toast.show({ message: "This track won't play right now. Check your connection, then press play again.", tone: "error" });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per failure, not when the toast API changes
  }, [failures]);
  if (!current) return null;
  return (
    <div className="desk-look pointer-events-none absolute inset-x-0 bottom-0 z-30 px-5 pb-[max(1rem,env(safe-area-inset-bottom))] max-md:hidden">
      <div className={`@container relative mx-auto ${wide ? "max-w-[1200px]" : "max-w-[720px]"}`}>
        <section ref={tall} data-player-bar aria-label="Now playing" className={`${SHELL} ${wide ? "rounded-[14px]" : "rounded-full"}`}>
          <VolumeNote volume={volume} muted={muted} touched={volumeTouched} className="pointer-events-none absolute -top-7 right-2 rounded-md bg-card px-1.5 py-0.5" />
          {wide ? <FullBar track={current} /> : <SmallBar track={current} />}
        </section>
      </div>
    </div>
  );
}
