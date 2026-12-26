"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { BufferRing, PlayerClock, PlayerWaveform, usePlayer, usePlayerTime, type PlayerTrack } from "@/components/Player";
import { useToast } from "@/components/Toast";
import { useNavPath } from "@/components/useNavPath";
import { VolumeNote } from "@/components/VolumeNote";
import type { WaveDrag } from "@/components/Waveform";
import { fmtTime } from "@/lib/format";
import { inTurn } from "@/lib/in-turn";
import { useRenderProbe } from "@/lib/render-probe";
import { clearDecision, decideTrack, undoDecision } from "./actions/review";
import { DeskIcon } from "./DeskLook";
import { playerExpanded, setPlayerExpanded } from "./playerExpandedStore";

const PLACEHOLDER = "/icons/mini-art.svg";

/**
 * A track's cover in the players: the link the server picked for it (lib/covers.ts playerCover), or the placeholder,
 * which also comes back when the picture won't load (artwork removed since the list was read). The placeholder is square: the corners are the caller's.
 */
export function Cover({ src, className, lazy = false, ...rest }: { src?: string | null; className: string; lazy?: boolean; "data-player-cover"?: boolean }) {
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
      className={`${className} object-cover`}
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

/**
 * The speaker (mute) and the volume beside it, always in view, so nothing depends on hovering. The same volume the keys
 * change (Shift+↑ / Shift+↓, M), remembered on this device. The Queue's bar on laptops only: phones and tablets use their
 * own buttons, and iOS ignores a page's volume. In the large player the slider slides out (VolumeSlide.tsx).
 */
export function VolumeControl() {
  const { volume, muted, setVolume } = usePlayer();
  const level = muted ? 0 : volume;
  return (
    <span className="flex shrink-0 items-center">
      <button type="button" onClick={() => setVolume(volume, !muted)} aria-pressed={muted} aria-label={muted ? "Unmute" : "Mute"} className={CONTROL}>
        <DeskIcon name={level === 0 ? "muted" : "vol"} className="size-[22px]" />
      </button>
      <input
        type="range"
        min={0}
        max={1}
        step={0.05}
        value={level}
        onChange={(e) => setVolume(Number(e.target.value), false)}
        aria-label="Volume"
        aria-valuetext={`${Math.round(level * 100)}%`}
        className="h-11 w-24 cursor-pointer"
      />
    </span>
  );
}

/** Play or pause, with the ring around it while audio loads. */
export function PlayPause({ className, icon, autoFocus = false }: { className: string; icon: string; autoFocus?: boolean }) {
  const { current, playing, buffering, toggle } = usePlayer();
  if (!current) return null;
  return (
    <button
      type="button"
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

/** The cover and the title: one button that opens the full player. */
function OpenPlayer({ track, className = "" }: { track: PlayerTrack; className?: string }) {
  return (
    <button
      type="button"
      data-open-player
      onClick={() => setPlayerExpanded(true)}
      aria-haspopup="dialog"
      aria-label={`Open the player: ${track.title}${track.artist ? `, ${track.artist}` : ""}`}
      className={`flex min-h-11 min-w-0 items-center gap-3 rounded-lg text-left ${className}`}
    >
      <Cover src={track.cover} data-player-cover className="size-11 shrink-0 rounded-lg" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px] font-semibold leading-5">{track.title}</span>
        {track.artist && <span className="block truncate text-[13px] leading-[18px] text-mute">{track.artist}</span>}
      </span>
    </button>
  );
}

/** How far the track has played: a 2px line along the bottom of the small bar. Its own piece, so only it follows the time. */
function ProgressLine({ length }: { length: number }) {
  const time = usePlayerTime();
  useRenderProbe("PlayerProgress");
  return (
    <span aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden rounded-[13px]">
      <span data-player-progress className="absolute inset-x-0 bottom-0 h-0.5 origin-left bg-(--color-lime)" style={{ transform: `scaleX(${length ? Math.min(1, time / length) : 0})` }} />
    </span>
  );
}

const SHELL = "pointer-events-auto relative rounded-[14px] border border-line bg-ink-2 px-2 py-[7px] text-bone shadow-(--desk-shadow)";

/** The small bar: cover and title (they open the full player), play or pause, and the line. */
function SmallBar({ track }: { track: PlayerTrack }) {
  const { duration } = usePlayer();
  return (
    <div className="flex items-center gap-3">
      <OpenPlayer track={track} className="flex-1" />
      <PlayPause className={CONTROL} icon="size-6" />
      <ProgressLine length={duration || track.duration || 0} />
    </div>
  );
}

/** Under 768px: the small bar at the bottom, over the phone tabs (BottomPair.tsx). */
export function MiniPlayer() {
  const { current, volume, muted, volumeTouched } = usePlayer();
  if (!current) return null;
  return (
    <div className="relative px-2.5 pb-2 tab:pb-[max(0.5rem,env(safe-area-inset-bottom))]">
      <section data-mini-player aria-label="Now playing" className={SHELL}>
        <VolumeNote volume={volume} muted={muted} touched={volumeTouched} className="pointer-events-none absolute -top-7 right-2 rounded-md bg-card px-1.5 py-0.5" />
        <SmallBar track={current} />
      </section>
    </div>
  );
}

/** The Queue on a laptop has the full bar: every control, the wave and the times. */
function FullBar({ track }: { track: PlayerTrack }) {
  const { duration, seek, skip, hasNext, hasPrev } = usePlayer();
  const [drag, setDrag] = useState<WaveDrag | null>(null);
  const d = duration || track.duration || 0;
  return (
    <div className="flex items-center gap-3">
      <OpenPlayer track={track} className="w-[200px] shrink-0" />
      <span className="flex shrink-0 items-center">
        <button type="button" onClick={() => skip(-1)} disabled={!hasPrev} aria-label="Previous track" className={CONTROL}>
          <DeskIcon name="prev" className="size-[22px]" />
        </button>
        <PlayPause className={CONTROL} icon="size-[26px]" />
        <button type="button" onClick={() => skip(1)} disabled={!hasNext} aria-label="Next track" className={CONTROL}>
          <DeskIcon name="next" className="size-[22px]" />
        </button>
      </span>
      <PlayerClock at={drag?.trackId === track.id ? drag.at * d : undefined} className="w-10 shrink-0 text-right font-mono text-[13px] text-mute tnum" />
      <div className="min-w-0 flex-1">
        <PlayerWaveform on trackId={track.id} onDrag={setDrag} length={d} peaks={track.peaks} onSeek={seek} height={30} label={`Seek ${track.title}`} />
      </div>
      <span className="w-10 shrink-0 font-mono text-[13px] text-mute tnum">{fmtTime(d)}</span>
      {track.decision !== undefined && <KeepHeart track={track} />}
      <VolumeControl />
    </div>
  );
}

/** From 768px: the bar sits inside the page column, never across the menu. The small one, and the full one on a laptop's Queue. */
export function PlayerBar() {
  const { current, failures, volume, muted, volumeTouched } = usePlayer();
  const onQueue = useNavPath() === "/dashboard/review";
  useRenderProbe("PlayerBar");
  const toast = useToast();
  useEffect(() => {
    // The full player says it itself, beside Try again.
    if (failures && !playerExpanded()) toast.show({ message: "This track won't play right now. Check your connection, then press play again.", tone: "error" });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per failure, not when the toast API changes
  }, [failures]);
  if (!current) return null;
  return (
    <div className="desk-look pointer-events-none absolute inset-x-0 bottom-0 z-30 px-5 pb-[max(1rem,env(safe-area-inset-bottom))] max-md:hidden">
      <div className={`relative mx-auto max-w-[720px] ${onQueue ? "lg:max-w-[1200px]" : ""}`}>
        <section data-player-bar aria-label="Now playing" className={SHELL}>
          <VolumeNote volume={volume} muted={muted} touched={volumeTouched} className="pointer-events-none absolute -top-7 right-2 rounded-md bg-card px-1.5 py-0.5" />
          <div className={onQueue ? "lg:hidden" : ""}>
            <SmallBar track={current} />
          </div>
          {onQueue && (
            <div className="max-lg:hidden">
              <FullBar track={current} />
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
