"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { Logo } from "@/components/Logo";
import { useNavPath } from "@/components/useNavPath";
import type { Notice } from "@/lib/notifications";
import { DESK_COLUMN, DESK_ICON_BUTTON, DeskIcon } from "./DeskLook";
import { deskMenuPath, setDeskMenu, subscribeDeskMenu } from "./deskMenuStore";
import { Notifications } from "./Notifications";
import { SEARCH, SETTINGS } from "./deskKeys";
import { useDeskKeys } from "./useDeskKeys";

/**
 * The row at the top of every desk page (new design, 19 Dec): the Menu button on tablets, the logo where the menu is
 * out of sight, then Search, Notifications and Settings. It scrolls with the page. Search has its own field in its
 * place, so the row isn't there.
 */
export function TopBar({ notices, canSend }: { notices: { items: Notice[]; unread: number }; canSend: boolean }) {
  const path = useNavPath();
  const [bell, setBell] = useState(false);
  const menuOpen = useSyncExternalStore(subscribeDeskMenu, deskMenuPath, () => null) === path;
  const root = useRef<HTMLDivElement>(null);
  useDeskKeys(canSend);

  // Outside click and Escape close the list.
  useEffect(() => {
    if (!bell) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Element;
      if (!root.current?.contains(t) && !t.closest?.("[data-sheet]")) setBell(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setBell(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [bell]);

  if (path === SEARCH) return null;
  const list = { items: notices.items, unread: notices.unread, onClose: () => setBell(false) };
  return (
    <header className={`desk-look relative z-40 ${DESK_COLUMN} pb-2 pt-[max(0.5rem,env(safe-area-inset-top))] tab:pt-[max(0.875rem,env(safe-area-inset-top))] lg:pt-5`}>
      <div className="flex min-h-12 items-center gap-1">
        <button type="button" onClick={() => setDeskMenu(path)} aria-label="Open menu" aria-haspopup="dialog" aria-expanded={menuOpen} aria-controls="desk-menu" className={`${DESK_ICON_BUTTON} -ml-2.5 max-tab:hidden lg:hidden`}>
          <DeskIcon name="side" className="size-[22px]" />
        </button>
        {path === SETTINGS ? (
          <h1 className="text-[26px] font-bold leading-[1.1] tracking-[-0.02em] tab:text-[30px]">Settings</h1>
        ) : (
          <Logo href="/" compact className="min-h-11 lg:hidden" />
        )}
        <span className="flex-1" />
        <Link href={SEARCH} aria-label="Search" className={DESK_ICON_BUTTON}>
          <DeskIcon name="search" className="size-[22px]" />
        </Link>
        <div ref={root} className="relative">
          <button type="button" onClick={() => setBell((o) => !o)} aria-expanded={bell} aria-label={notices.unread ? `Notifications, ${notices.unread} new` : "Notifications"} className={DESK_ICON_BUTTON}>
            <DeskIcon name="bell" className="size-[22px]" />
            {notices.unread > 0 && <span aria-hidden className="absolute right-2.5 top-2.5 size-2 rounded-full bg-(--color-lime)" />}
          </button>
          {bell &&
            (window.matchMedia("(max-width: 1023px)").matches
              ? // Out of the page's own column, or the sheet would sit under the tabs.
                createPortal(<Notifications sheet {...list} />, document.getElementById("theme-root") ?? document.body)
              : <Notifications {...list} />)}
        </div>
        <Link href={SETTINGS} aria-label="Settings" aria-current={path.startsWith(SETTINGS) ? "page" : undefined} className={`${DESK_ICON_BUTTON} aria-[current]:text-lime`}>
          <DeskIcon name="gear" className="size-[22px]" />
        </Link>
      </div>
    </header>
  );
}
