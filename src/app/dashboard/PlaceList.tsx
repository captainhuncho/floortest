"use client";

import { DeskCover } from "./DeskLook";

export type Place = { id: number | null; name: string; cover?: string | null; /** What it is and how much is in it. */ line?: string };

/** Choosing where something goes: covers and names, up to two lines each. Leave out the place it's already in. */
export function PlaceList<T extends Place>({ places, busy, onPick }: { places: T[]; busy: boolean; onPick: (p: T) => void }) {
  return (
    <ul className="flex flex-col divide-y divide-line border-t border-line">
      {places.map((p) => (
        <li key={p.id ?? "none"}>
          <button type="button" disabled={busy} onClick={() => onPick(p)} className="-mx-2 flex min-h-[60px] w-[calc(100%+1rem)] items-center gap-3 rounded-lg px-2 py-2 text-left text-bone transition-colors hover:bg-(--desk-sec) focus-visible:-outline-offset-2 disabled:opacity-45">
            <DeskCover src={p.cover ?? null} name={p.name} className="size-11 rounded-lg text-[13px]" />
            <span className="min-w-0 flex-1">
              <span className="line-clamp-2 text-[16px] font-semibold leading-5 [overflow-wrap:anywhere]">{p.name}</span>
              {p.line && <span className="block truncate text-[14px] leading-5 text-mute tnum">{p.line}</span>}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
