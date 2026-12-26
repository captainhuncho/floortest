"use client";

import { useEffect, useRef, useState } from "react";
import { usePlayer } from "@/components/Player";
import { DeskIcon } from "./DeskLook";
import { CONTROL } from "./PlayerBars";

/** How long the slider stays once the pointer has left it and the speaker. */
const CLOSE_MS = 300;

/** The keys the speaker and the slider use themselves. Any other belongs to the page and leaves the slider as it is. */
const SPEAKER_KEYS = ["Enter", " "];
const SLIDER_KEYS = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"];

/** iPhone and iPad browsers don't let a page set their volume: the level reads back as it was. */
function canSetVolume() {
  const probe = document.createElement("audio");
  probe.volume = 0.5;
  return probe.volume === 0.5;
}

/**
 * The volume in the laptop's large player and the Queue's wide bar (owner, 26 Dec): only the speaker at rest, and the
 * slider slides out beside it when the pointer is on the speaker, the keyboard reaches either, or a finger taps the
 * speaker (that first tap doesn't mute). Its room is always kept, so nothing moves. It never closes in the middle of a
 * drag. Rendered in the browser only: neither shows before a track is loaded.
 */
export function VolumeSlide() {
  const { volume, muted, setVolume } = usePlayer();
  const level = muted ? 0 : volume;
  const [settable] = useState(canSetVolume);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  const speaker = useRef<HTMLButtonElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // What holds it open. Focus left behind by a mouse click is not one of them.
  const over = useRef(false);
  const dragging = useRef(false);
  const byKeyboard = useRef(false);
  /** This press on the speaker is the finger's first: it opens the slider instead of muting. */
  const opensOnly = useRef(false);

  const show = () => {
    clearTimeout(timer.current);
    if (settable) setOpen(true);
  };
  const hideSoon = () => {
    clearTimeout(timer.current);
    if (over.current || dragging.current || byKeyboard.current) return;
    timer.current = setTimeout(() => setOpen(false), CLOSE_MS);
  };
  useEffect(() => () => clearTimeout(timer.current), []);

  useEffect(() => {
    if (!open) return;
    // The next click belongs to the tap that closed the slider, so it does nothing else.
    let swallow = false;
    const onDown = (e: PointerEvent) => {
      swallow = false;
      if (e.pointerType === "mouse" || box.current?.contains(e.target as Node)) return;
      swallow = true;
      // Not the keyboard's any more, so losing the focus doesn't close it before the click is caught.
      byKeyboard.current = false;
      e.stopPropagation();
    };
    const onClick = (e: MouseEvent) => {
      if (!swallow) return;
      swallow = false;
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
    };
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("click", onClick, true);
    };
  }, [open]);

  /** Follows the press to its end, wherever the pointer is by then. */
  const startDrag = (e: React.PointerEvent<HTMLInputElement>) => {
    dragging.current = true;
    const slider = e.currentTarget;
    const mouse = e.pointerType === "mouse";
    const end = () => {
      window.removeEventListener("pointerup", end, true);
      window.removeEventListener("pointercancel", end, true);
      dragging.current = false;
      if (!mouse) return;
      // Out of sight, it would still take the page's keys (K, J, Space…) for typing. In the full player there are none.
      if (!slider.closest("dialog")) slider.blur();
      hideSoon();
    };
    window.addEventListener("pointerup", end, true);
    window.addEventListener("pointercancel", end, true);
  };

  return (
    <span
      ref={box}
      data-volume-slide={open ? "open" : "shut"}
      className="flex shrink-0 items-center"
      onPointerDown={() => {
        byKeyboard.current = false;
      }}
      onPointerEnter={(e) => {
        if (e.pointerType !== "mouse") return;
        over.current = true;
        clearTimeout(timer.current);
      }}
      onPointerLeave={(e) => {
        if (e.pointerType !== "mouse") return;
        over.current = false;
        hideSoon();
      }}
      onFocus={(e) => {
        if (!e.target.matches(":focus-visible")) return;
        byKeyboard.current = true;
        show();
      }}
      onBlur={(e) => {
        if (e.currentTarget.contains(e.relatedTarget)) return;
        const held = byKeyboard.current;
        byKeyboard.current = false;
        if (held && !over.current && !dragging.current) setOpen(false);
      }}
      onKeyDown={(e) => {
        opensOnly.current = false;
        if (e.key !== "Escape") {
          if (!(e.target === speaker.current ? SPEAKER_KEYS : SLIDER_KEYS).includes(e.key)) return;
          byKeyboard.current = true;
          return show();
        }
        if (!open) return;
        // Only the slider goes; the next Escape closes the full player.
        e.preventDefault();
        e.stopPropagation();
        clearTimeout(timer.current);
        speaker.current?.focus();
        byKeyboard.current = false;
        setOpen(false);
      }}
    >
      <button
        ref={speaker}
        type="button"
        onPointerEnter={(e) => e.pointerType === "mouse" && show()}
        onPointerDown={(e) => {
          opensOnly.current = settable && e.pointerType !== "mouse" && !open;
        }}
        onClick={() => {
          if (!opensOnly.current) return setVolume(volume, !muted);
          opensOnly.current = false;
          show();
        }}
        aria-pressed={muted}
        aria-label={muted ? "Unmute" : "Mute"}
        className={CONTROL}
      >
        <DeskIcon name={level === 0 ? "muted" : "vol"} className="size-[22px]" />
      </button>
      {settable && (
        <input
          type="range"
          min={0}
          max={1}
          step={0.05}
          value={level}
          onPointerDown={startDrag}
          onChange={(e) => setVolume(Number(e.target.value), false)}
          aria-label="Volume"
          aria-valuetext={`${Math.round(level * 100)}%`}
          // Slid shut by a clip, not hidden, so the keyboard and screen readers still reach it. 6px past its edges for the focus ring.
          className={`h-11 w-24 transition-[clip-path] duration-150 ease-out motion-reduce:transition-none ${open ? "cursor-pointer [clip-path:inset(-6px)]" : "pointer-events-none [clip-path:inset(-6px_100%_-6px_-6px)]"}`}
        />
      )}
    </span>
  );
}
