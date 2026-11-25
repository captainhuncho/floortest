"use client";

import { useEffect, useMemo, useRef } from "react";
import { overlayOpen } from "@/components/useShortcuts";
import { SWIPE_LINE, swipeIntent, swipeOutcome, swipeProgress, swipeTilt, type SwipeDecision } from "@/lib/card-swipe";

/** How long the card takes to leave once a swipe has decided, and to spring back when it hasn't. */
const LEAVE_MS = 160;
const EASE = `transform ${LEAVE_MS}ms cubic-bezier(.23,1,.32,1)`;

function haptic() {
  const cap = (window as unknown as { Capacitor?: { Plugins?: { Haptics?: { impact: (o: { style: string }) => Promise<void> } } } }).Capacitor;
  if (cap?.Plugins?.Haptics) void cap.Plugins.Haptics.impact({ style: "LIGHT" }).catch(() => {});
  else navigator.vibrate?.(8);
}

/**
 * The Queue's hero card follows a sideways drag (finger, mouse or pen): right is Keep, left is Not for me. Letting go
 * past the line, or with a quick flick, decides; anything less springs back.
 *
 * What it leaves alone: a press that moves up or down first stays the page's own scroll and pull to refresh (the card
 * is `touch-action: pan-y`, and the drag only starts once the movement is clearly sideways); a press that barely
 * moves is still a tap. With Reduce Motion the card stays where it is: only the Keep / Not for me stamp shows.
 *
 * Returns the ref for the card; `moved()`, true when the press that just ended was a drag or a scroll, so the
 * card's click handler can ignore it; and `leaving()`, true while a decided card is on its way out, so a key or
 * button pressed in that moment can't decide a second time.
 */
export function useCardSwipe(onDecide: (d: SwipeDecision) => void) {
  const ref = useRef<HTMLDivElement>(null);
  const wasMoved = useRef(false);
  const isLeaving = useRef(false);
  const latest = useRef(onDecide);
  useEffect(() => {
    latest.current = onDecide;
  });

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let pointer = -1;
    let x0 = 0;
    let y0 = 0;
    let t0 = 0;
    let dx = 0;
    let mode: "idle" | "wait" | "drag" = "idle";
    let leaving: ReturnType<typeof setTimeout> | null = null;
    let settling: ReturnType<typeof setTimeout> | null = null;

    const paint = (x: number) => {
      if (settling) clearTimeout(settling);
      settling = null;
      el.style.setProperty("--swipe", String(swipeProgress(x)));
      if (x) el.dataset.swipe = x > 0 ? "kept" : "passed";
      if (!reduce) el.style.transform = x ? `translateX(${x}px) rotate(${swipeTilt(x)}deg)` : "";
    };
    const rest = (animate: boolean) => {
      const glide = animate && !reduce;
      el.style.transition = glide ? EASE : "none";
      paint(0);
      // The mark comes off once the card is back in place: until then the page still clips it (globals.css).
      const clear = () => delete el.dataset.swipe;
      if (glide) settling = setTimeout(clear, LEAVE_MS);
      else clear();
    };

    const down = (e: PointerEvent) => {
      // One finger or the main mouse button only; a layer over the page (More, Reply) owns the gesture.
      if (!e.isPrimary || e.button !== 0 || overlayOpen() || leaving) return;
      pointer = e.pointerId;
      x0 = e.clientX;
      y0 = e.clientY;
      t0 = performance.now();
      dx = 0;
      mode = "wait";
      wasMoved.current = false;
    };
    const move = (e: PointerEvent) => {
      if (e.pointerId !== pointer || mode === "idle") return;
      const x = e.clientX - x0;
      const y = e.clientY - y0;
      if (mode === "wait") {
        const intent = swipeIntent(x, y);
        if (intent === "wait") return;
        wasMoved.current = true;
        // Up or down: the page scrolls (or pulls to refresh); this press is no longer ours.
        if (intent === "scroll") return void (mode = "idle");
        mode = "drag";
        el.style.transition = "none";
        try {
          el.setPointerCapture(pointer);
        } catch {
          // The pointer already ended: the next event closes the drag.
        }
      }
      if (Math.abs(dx) < SWIPE_LINE !== Math.abs(x) < SWIPE_LINE) haptic();
      dx = x;
      paint(x);
    };
    const up = (e: PointerEvent) => {
      if (e.pointerId !== pointer) return;
      pointer = -1;
      if (mode !== "drag") return void (mode = "idle");
      mode = "idle";
      const decision = swipeOutcome(dx, performance.now() - t0);
      if (!decision) return rest(true);
      if (reduce) {
        rest(false);
        return latest.current(decision);
      }
      el.style.transition = EASE;
      paint(Math.sign(dx) * window.innerWidth);
      isLeaving.current = true;
      leaving = setTimeout(() => {
        leaving = null;
        isLeaving.current = false;
        latest.current(decision);
        // The next track usually replaces this card at once; when there is none, the card comes back as it was.
        rest(false);
      }, LEAVE_MS);
    };
    const cancel = (e: PointerEvent) => {
      if (e.pointerId !== pointer) return;
      pointer = -1;
      if (mode === "drag") rest(true);
      mode = "idle";
    };

    el.addEventListener("pointerdown", down);
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", cancel);
    return () => {
      el.removeEventListener("pointerdown", down);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", cancel);
      if (leaving) clearTimeout(leaving);
      if (settling) clearTimeout(settling);
      isLeaving.current = false;
    };
  }, []);

  return useMemo(() => ({ ref, moved: () => wasMoved.current, leaving: () => isLeaving.current }), []);
}
