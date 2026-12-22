"use client";

import Link from "next/link";
import type { CollectionsTab } from "./add-items";

/**
 * The two tabs of Collections (owner, 19 Nov; option 66, 20 Nov): Callouts (playlists senders send into through your
 * link) and Projects (playlists of your own tracks). They replace All / Callouts / Projects. The tab lives in `?tab=`;
 * old `?kind=callouts` links and /dashboard/projects (a redirect) still land on the right one. Each tab keeps its own
 * address, so the tabs are links; the arrow keys move between them as in any tab list.
 */
const TABS: { key: CollectionsTab; href: string; label: string }[] = [
  { key: "callouts", href: "/dashboard/collections?tab=callouts", label: "Callouts" },
  { key: "projects", href: "/dashboard/collections?tab=projects", label: "Projects" },
];

export function CollectionsTabs({ on }: { on: CollectionsTab }) {
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    const tabs = [...e.currentTarget.querySelectorAll<HTMLAnchorElement>("[role=tab]")];
    const at = tabs.indexOf(document.activeElement as HTMLAnchorElement);
    if (at < 0) return;
    e.preventDefault();
    tabs[(at + (e.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length].focus();
  };
  return (
    <div role="tablist" aria-label="Collections" onKeyDown={onKeyDown} className="flex gap-1 rounded-[14px] border border-line bg-card p-1">
      {TABS.map((t) => {
        const current = on === t.key;
        return (
          <Link
            key={t.key}
            href={t.href}
            role="tab"
            aria-selected={current}
            tabIndex={current ? 0 : -1}
            className={`inline-flex min-h-11 min-w-[84px] flex-1 items-center justify-center rounded-[10px] px-3 md:min-w-[100px] text-[14px] font-semibold transition-colors ${current ? "bg-well text-bone" : "text-mute hover:text-bone"}`}
          >
            {t.label}
          </Link>
        );
      })}
    </div>
  );
}

/**
 * The tab header (owner, 21 Dec): the tabs stay in the middle whatever stands beside them; the sort, then + Add, on the
 * right. On phones + Add floats at the foot instead (AddMenu places itself). The room line is under them.
 */
export function CollectionsBar({ on, room, sort, add }: { on: CollectionsTab; /** One quiet line, e.g. "12 of 500 tracks used on your plan". */ room?: React.ReactNode; /** The order of the list (Callouts). */ sort?: React.ReactNode; /** The + Add menu, when someone here may add. */ add?: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
        <div className="col-start-2">
          <CollectionsTabs on={on} />
        </div>
        <div className="flex items-center justify-end gap-2">
          {sort}
          {add}
        </div>
      </div>
      {room && <p className="text-[13px] text-mute tnum">{room}</p>}
    </div>
  );
}
