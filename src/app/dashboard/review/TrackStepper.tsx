"use client";

import { useStep, type Step } from "./QueueState";

/**
 * Back and forward through the tracks in this view (owner, 28 Oct), in the line above the hero card from 768px up.
 * Phones step from More (Previous track, Next track) and the list; a sideways swipe on the card decides the track
 * (direction D, 20 Nov), so it no longer turns the page. The arrow keys and J move too (DecisionRail).
 */
export function TrackStepper({ fromId, prev, next, position }: { fromId: number; prev: Step; next: Step; position: string | null }) {
  const step = useStep(fromId);
  const btn = "grid size-11 place-items-center rounded-[11px] border border-line bg-well text-bone transition-colors hover:border-line-2 disabled:text-faint disabled:opacity-50";
  return (
    <div className="flex shrink-0 items-center gap-0.5">
      <button type="button" className={btn} aria-label="Previous track" disabled={!prev} onClick={() => step(prev)}>
        <Chevron back />
      </button>
      {position && <span className="min-w-11 px-1 text-center text-[11px] whitespace-nowrap text-mute tnum">{position}</span>}
      <button type="button" className={btn} aria-label="Next track" disabled={!next} onClick={() => step(next)}>
        <Chevron />
      </button>
    </div>
  );
}

function Chevron({ back = false }: { back?: boolean }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d={back ? "M15 6l-6 6 6 6" : "M9 6l6 6-6 6"} />
    </svg>
  );
}
