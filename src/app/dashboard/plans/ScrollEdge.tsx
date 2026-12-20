"use client";

import { useEffect, useRef, useState } from "react";

/**
 * A table that may be wider than its card: it scrolls sideways, with a soft edge on the right while there is more to
 * see. The edge never takes a touch. Focusable so keyboard users can scroll it too. `relative` keeps the cells' hidden
 * words (sr-only, so absolute) inside this scroll area: without it they made the whole page wider than a phone.
 */
export function ScrollEdge({ labelledBy, children }: { labelledBy: string; children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const look = () => setMore(el.scrollWidth - el.clientWidth - el.scrollLeft > 1);
    const ro = new ResizeObserver(look);
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    el.addEventListener("scroll", look, { passive: true });
    return () => {
      ro.disconnect();
      el.removeEventListener("scroll", look);
    };
  }, []);
  return (
    <div className="relative">
      <div ref={box} className="relative overflow-x-auto overscroll-x-contain" tabIndex={0} role="region" aria-labelledby={labelledBy}>
        {children}
      </div>
      <div aria-hidden data-more={more || undefined} className="pointer-events-none absolute inset-y-0 right-0 z-[2] w-7 bg-linear-to-l from-card to-transparent opacity-0 transition-opacity data-more:opacity-100" />
    </div>
  );
}
