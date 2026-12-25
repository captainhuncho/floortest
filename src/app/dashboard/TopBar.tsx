"use client";

import Link from "next/link";
import { Suspense, useEffect, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { Logo } from "@/components/Logo";
import { useNavPath } from "@/components/useNavPath";
import type { Notice } from "@/lib/notifications";
import { DESK_COLUMN, DESK_ICON_BUTTON, DeskIcon } from "./DeskLook";
import { linkName, type TeamDesk } from "./linkWords";
import { deskMenuPath, setDeskMenu, subscribeDeskMenu } from "./deskMenuStore";
import { Notifications } from "./Notifications";
import { QUEUE } from "./review/queueAddress";
import { QueueTools } from "./review/QueueTools";
import { SEARCH, SETTINGS } from "./deskKeys";
import { useDeskKeys } from "./useDeskKeys";

/** Why the link isn't taking tracks: said by a mark on the closed Menu button, as the open menu says it in words. */
const LINK_OFF = {
  full: { icon: "info", tone: "text-danger", label: () => "Open menu, your desk is full" },
  paused: { icon: "pause", tone: "", label: (desk: TeamDesk) => `Open menu, ${desk ? linkName(desk) : "your link"} is paused` },
} as const;

type Props = { notices: { items: Notice[]; unread: number }; canSend: boolean; linkOff: keyof typeof LINK_OFF | null; /** The desk's name when it is a team's, null on your own. */ desk: TeamDesk };

/**
 * The row at the top of every desk page (new design, 19 Dec): the Menu button on tablets, the logo where the menu is
 * out of sight, then Search, Notifications and Settings. It scrolls with the page. A laptop's Queue
 * has its title here, and its list's search and Filters in place of the Search icon. Search has its own field in its
 * place, so the row isn't there.
 */
export function TopBar({ notices, canSend, linkOff, desk }: Props) {
  const path = useNavPath();
  const [bell, setBell] = useState(false);
  const menuOpen = useSyncExternalStore(subscribeDeskMenu, deskMenuPath, () => null) === path;
  const mark = linkOff && !menuOpen ? LINK_OFF[linkOff] : null;
  useDeskKeys(canSend);

  useEffect(() => {
    if (!bell) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setBell(false);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [bell]);

  if (path === SEARCH) return null;
  return (
    <header className={`desk-look relative z-40 ${DESK_COLUMN} pb-2 pt-[max(0.5rem,env(safe-area-inset-top))] tab:pt-[max(0.875rem,env(safe-area-inset-top))] lg:pt-5`}>
      <div className="flex min-h-12 items-center gap-1">
        <button type="button" onClick={() => setDeskMenu(path)} aria-label={mark?.label(desk) ?? "Open menu"} aria-haspopup="dialog" aria-expanded={menuOpen} aria-controls="desk-menu" className={`${DESK_ICON_BUTTON} group -ml-2.5 max-tab:hidden lg:hidden`}>
          <DeskIcon name="side" className="size-[22px]" />
          {mark && (
            <span aria-hidden className={`absolute bottom-[5px] right-[3px] grid size-[18px] place-items-center rounded-full bg-ink transition-colors group-hover:bg-ink-4 ${mark.tone}`}>
              <DeskIcon name={mark.icon} className="size-[13px] [stroke-width:2.4]" />
            </span>
          )}
        </button>
        {path === SETTINGS ? (
          <h1 className="text-[26px] font-bold leading-[1.1] tracking-[-0.02em] tab:text-[30px]">Settings</h1>
        ) : (
          <>
            <Logo href="/" compact className="min-h-11 lg:hidden" />
            {/* A laptop's Queue has its title and its own search on this row; below 1024px the page draws them. */}
            {path === QUEUE && <h1 className="text-[34px] font-bold leading-[1.1] tracking-[-0.02em] max-lg:hidden">Review Queue</h1>}
          </>
        )}
        <span className="flex-1" />
        {path === QUEUE && (
          <Suspense>
            <QueueTools id="queue-q-top" className="queue-top-tools w-[322px]" />
          </Suspense>
        )}
        {/* On phones the Settings page has only its title here, as drawn; Search and the bell are a tab away. */}
        <div className={`flex items-center gap-1 ${path === SETTINGS ? "max-tab:hidden" : ""}`}>
          <Link href={SEARCH} aria-label="Search" className={`${DESK_ICON_BUTTON} ${path === QUEUE ? "queue-top-search" : ""}`}>
            <DeskIcon name="search" className="size-[22px]" />
          </Link>
          <button type="button" onClick={() => setBell(true)} aria-haspopup="dialog" aria-expanded={bell} aria-label={notices.unread ? `Notifications, ${notices.unread} new` : "Notifications"} className={DESK_ICON_BUTTON}>
            <DeskIcon name="bell" className="size-[22px]" />
            {notices.unread > 0 && <span aria-hidden className="absolute right-2.5 top-2.5 size-2 rounded-full bg-(--color-lime)" />}
          </button>
          <Link href={SETTINGS} aria-label="Settings" aria-current={path.startsWith(SETTINGS) ? "page" : undefined} className={`${DESK_ICON_BUTTON} aria-[current]:text-lime`}>
            <DeskIcon name="gear" className="size-[22px]" />
          </Link>
        </div>
        {/* Out of the page's own column, or the sheet would sit under the tabs. */}
        {bell && createPortal(<Notifications items={notices.items} unread={notices.unread} onClose={() => setBell(false)} />, document.getElementById("theme-root") ?? document.body)}
      </div>
    </header>
  );
}
