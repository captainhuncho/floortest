"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { fmtTime } from "@/lib/format";

type Props = {
  peaks: number[] | null;
  progress?: number; // 0..1
  height?: number;
  onSeek?: (fraction: number) => void;
  label?: string;
  className?: string;
  dim?: boolean;
  /** Track length in seconds, so screen readers hear "0:42 of 6:12" rather than a percentage. */
  duration?: number;
  /** The track it shows, where one waveform follows the player from track to track: a drag never moves the next one. */
  trackId?: number;
  /** Where the marker is while it is dragged, then null: a time shown beside the wave follows it. */
  onDrag?: (drag: WaveDrag | null) => void;
};
export type WaveDrag = { at: number; trackId?: number };

/** Sideways travel before a press becomes a drag; less is a click. */
const DRAG_PX = 3;

/**
 * Where it can seek: click a spot, use the arrow keys, or press and drag the marker. The sound keeps playing during a drag
 * and moves once, when the pointer lets go. Escape, or the page taking over a finger's scroll, leaves it where it was.
 */
export function Waveform({ peaks, progress: played = 0, height = 36, onSeek, label, className = "", dim, duration, trackId, onDrag }: Props) {
  const ref = useRef<SVGSVGElement>(null);
  const press = useRef<{ pointer: number; x: number; trackId?: number; moved: boolean } | null>(null);
  /** The click that ends a drag is not a click. */
  const dragged = useRef(false);
  const [drag, setDrag] = useState<WaveDrag | null>(null);
  const held = !!drag && drag.trackId === trackId;
  const progress = held ? drag.at : played;
  const data = peaks && peaks.length ? peaks : Array.from({ length: 90 }, () => 0.08);
  const n = data.length;
  const cut = progress * n;
  const interactive = !!onSeek;
  // Mouse hover previews where a click would land: the bars up to the cursor light a little (owner, 1 Nov).
  const [hover, setHover] = useState<number | null>(null);
  const hoverCut = hover == null || held ? -1 : hover * n;

  const spot = (clientX: number) => {
    const r = ref.current!.getBoundingClientRect();
    return Math.min(1, Math.max(0, (clientX - r.left) / r.width));
  };
  const move = useCallback(
    (to: WaveDrag | null) => {
      setDrag(to);
      onDrag?.(to);
    },
    [onDrag],
  );
  const letGo = useCallback(() => {
    press.current = null;
    move(null);
  }, [move]);
  // Escape ends the drag and nothing else: the player around it stays open.
  const dragging = drag !== null;
  useEffect(() => {
    if (!dragging) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      letGo();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [dragging, letGo]);

  // Chrome draws its own blue box round a focused svg, also after a mouse press: an outline is for the keyboard only.
  return (
    <svg
      ref={ref}
      viewBox={`0 0 ${n * 3} ${height}`}
      preserveAspectRatio="none"
      className={`block w-full rounded-sm outline-offset-4 focus-visible:outline-2 focus-visible:outline-lime not-focus-visible:outline-none ${interactive ? "cursor-pointer touch-pan-y touch-pinch-zoom select-none" : ""} ${className}`}
      style={{ height }}
      onClick={(e) => {
        if (!dragged.current) return onSeek?.(spot(e.clientX));
        dragged.current = false;
        e.stopPropagation();
      }}
      onPointerDown={(e) => {
        dragged.current = false;
        if (!interactive || e.button !== 0 || !e.isPrimary) return;
        press.current = { pointer: e.pointerId, x: e.clientX, trackId, moved: false };
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (!interactive) return;
        if (e.pointerType === "mouse") setHover(spot(e.clientX));
        const p = press.current;
        if (!p || p.pointer !== e.pointerId || (!p.moved && Math.abs(e.clientX - p.x) < DRAG_PX)) return;
        p.moved = true;
        dragged.current = true;
        move({ at: spot(e.clientX), trackId: p.trackId });
      }}
      onPointerUp={(e) => {
        const p = press.current;
        if (!p || p.pointer !== e.pointerId) return;
        if (p.moved && p.trackId === trackId) onSeek?.(spot(e.clientX));
        letGo();
      }}
      onPointerCancel={letGo}
      onPointerLeave={() => setHover(null)}
      onKeyDown={(e) => {
        if (!onSeek) return;
        const step = e.shiftKey ? 0.1 : 0.02;
        if (e.key === "ArrowRight") onSeek(Math.min(1, progress + step));
        else if (e.key === "ArrowLeft") onSeek(Math.max(0, progress - step));
        else return;
        e.preventDefault();
        e.stopPropagation();
      }}
      tabIndex={interactive ? 0 : undefined}
      role={interactive ? "slider" : "img"}
      aria-hidden={interactive || label ? undefined : true}
      aria-label={label ?? (interactive ? "Playback position" : undefined)}
      aria-valuemin={interactive ? 0 : undefined}
      aria-valuemax={interactive ? 100 : undefined}
      aria-valuenow={interactive ? Math.round(progress * 100) : undefined}
      aria-valuetext={interactive ? (duration ? `${fmtTime(progress * duration)} of ${fmtTime(duration)}` : `${Math.round(progress * 100)} percent`) : undefined}
    >
      {data.map((p, i) => {
        const h = Math.max(1.5, p * (height - 2));
        return (
          <rect
            key={i}
            x={i * 3}
            y={(height - h) / 2}
            width={2}
            height={h}
            rx={1}
            className={`transition-[fill-opacity] duration-100 ${i < cut ? "fill-bone" : dim ? "fill-dim" : "fill-wave"}`}
            fillOpacity={i >= cut && i < hoverCut ? 1 : i < cut ? 1 : 0.85}
          />
        );
      })}
      {interactive && (held || (progress > 0 && progress < 1)) && <rect x={Math.min(n * 3 - 1.5, Math.max(0, cut * 3 - 1))} y={0} width={1.5} height={height} rx={0.75} className="fill-lime" opacity={0.9} />}
      {hover != null && !held && <rect x={Math.max(0, hover * n * 3 - 0.75)} y={0} width={1} height={height} className="fill-bone" opacity={0.45} />}
    </svg>
  );
}
