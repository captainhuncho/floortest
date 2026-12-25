"use client";

import { useEffect, useRef } from "react";

/** The cover loses 9px for every 10px scrolled and stops at 40 percent (owner, 20 Dec). */
const RATE = 0.9;
const SMALLEST = 0.4;

/** How big the cover is drawn once the page has scrolled `down` px, as a share of its full size. */
export const coverScale = (down: number, size: number) => (down <= 0 || size <= 0 ? 1 : Math.max(SMALLEST, 1 - (RATE * down) / size));

/**
 * A folder page's cover. Below 768px it shrinks towards the name as the page scrolls and grows back on the way up; the
 * space it takes never changes, so the list doesn't jump. On a tablet or laptop it stays beside the list at full size. With Reduce
 * Motion it keeps its size and scrolls away.
 */
export function ShrinkingCover({ className, children }: { className: string; children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const still = window.matchMedia("(min-width: 768px), (prefers-reduced-motion: reduce)");
    const main = document.getElementById("main");
    let frame = 0;
    const draw = () => {
      frame = 0;
      const el = box.current;
      if (!el) return;
      // Phones scroll the window, wider screens scroll #main.
      const scale = still.matches ? 1 : coverScale(window.scrollY + (main?.scrollTop ?? 0), el.offsetHeight);
      el.style.transform = scale === 1 ? "" : `scale(${scale})`;
    };
    const ask = () => {
      frame ||= requestAnimationFrame(draw);
    };
    ask();
    document.addEventListener("scroll", ask, { capture: true, passive: true });
    still.addEventListener("change", ask);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("scroll", ask, { capture: true });
      still.removeEventListener("change", ask);
    };
  }, []);
  return (
    <div ref={box} className={`origin-bottom ${className}`}>
      {children}
    </div>
  );
}
