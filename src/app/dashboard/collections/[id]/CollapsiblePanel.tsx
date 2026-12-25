"use client";

import { useEffect, useId, useState } from "react";
import { Icon } from "@/components/Kit";

const key = (id: number) => `ft:collection-panel:${id}`;

/**
 * About this callout (owner, 16 Nov: "make this collapsible"; before the tracks since 21 Dec): folded to its numbers at
 * every size until the person opens it; their choice is remembered per callout.
 */
export function CollapsiblePanel({ collectionId, summary, children }: { collectionId: number; summary: React.ReactNode; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const bodyId = useId();

  useEffect(() => {
    try {
      // The saved choice can only be read after hydration.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setOpen(localStorage.getItem(key(collectionId)) === "1");
    } catch {}
  }, [collectionId]);

  const toggle = () => {
    const next = !open;
    setOpen(next);
    try {
      localStorage.setItem(key(collectionId), next ? "1" : "0");
    } catch {}
  };

  return (
    <section aria-labelledby="about-h" className="flex flex-col rounded-[12px] bg-(--desk-sec) px-4">
      <button type="button" onClick={toggle} aria-expanded={open} aria-controls={bodyId} className="-mx-4 flex min-h-[52px] items-center justify-between gap-3 rounded-[12px] px-4 py-2 text-left">
        <span className="min-w-0">
          <span id="about-h" className="block text-[15px] font-semibold text-bone">
            About this callout
          </span>
          <span className="block text-[13px] text-mute tnum">{summary}</span>
        </span>
        <Icon name="chev" className={`size-4 shrink-0 text-mute transition-transform duration-200 motion-reduce:transition-none ${open ? "-rotate-90" : "rotate-90"}`} />
      </button>
      <div id={bodyId} inert={!open} className={`grid transition-[grid-template-rows] duration-200 ease-out motion-reduce:transition-none ${open ? "grid-rows-[1fr]" : "grid-rows-[0fr]"}`}>
        <div className="min-h-0 overflow-hidden">
          <div className="flex flex-col gap-3 pb-4 pt-2">{children}</div>
        </div>
      </div>
    </section>
  );
}
