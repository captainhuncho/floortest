"use client";

import Link from "next/link";
import { Suspense, use, useEffect, useRef, useSyncExternalStore } from "react";
import { Logo } from "@/components/Logo";
import { useFocusTrap } from "@/components/useFocusTrap";
import { useNavPath } from "@/components/useNavPath";
import type { MenuGroups, MenuItem } from "@/lib/desk-menu";
import { DeskCover, DeskIcon, type DeskIconName } from "./DeskLook";
import { deskMenuPath, setDeskMenu, subscribeDeskMenu } from "./deskMenuStore";
import { linkPausedNotice, theLink, type TeamDesk } from "./linkWords";
import { morePlacesFor, placesFor } from "./places";

const close = () => setDeskMenu(null);

type Props = {
  needsReview: number;
  /** Members can't send as the account, so Send isn't offered on a team desk. */
  canSend: boolean;
  canViewAnalytics: boolean;
  /** Still loading when the page is ready; last in the menu, so nothing moves when they arrive. */
  groups: Promise<MenuGroups>;
  cap: { used: number; limit: number; full: boolean };
  paused: boolean;
  /** The desk's name when it is a team's, null on your own: the paused notice says whose link it is. */
  desk: TeamDesk;
};

/**
 * The desk menu (new design, 19 Dec): the primary places, More, then the newest callouts and projects. From 1024px it is always
 * open beside the page; from 600px it slides in over the page from the Menu button (TopBar); phones have the tabs
 * instead (MobileTabBar).
 */
export function Sidebar({ needsReview, canSend, canViewAnalytics, groups, cap, paused, desk }: Props) {
  const path = useNavPath();
  const open = useSyncExternalStore(subscribeDeskMenu, deskMenuPath, () => null) === path;
  const panel = useRef<HTMLElement>(null);
  useFocusTrap(panel, open);
  // On every page, so nobody forgets a link that isn't taking tracks (19 Dec). Full comes first: turning the link on won't help then.
  const notice = cap.full
    ? { href: "/dashboard/plans", icon: "info" as const, tone: "text-danger", text: `Your desk is full (${cap.used}/${cap.limit.toLocaleString("en-US")}), so ${theLink(desk)} has stopped taking new tracks. Delete tracks you're done with, or see plans` }
    : paused
      ? { href: "/dashboard/settings", icon: "pause" as const, tone: "", text: linkPausedNotice(desk) }
      : null;

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    // Widened to a laptop, the menu is simply there: nothing is open any more.
    const wide = window.matchMedia("(min-width: 64rem)");
    document.addEventListener("keydown", onKey);
    wide.addEventListener("change", close);
    return () => {
      document.removeEventListener("keydown", onKey);
      wide.removeEventListener("change", close);
    };
  }, [open]);

  function menuLink(p: { href: string; label: string; icon: DeskIconName }, here: boolean) {
    return (
      <Link
        key={p.href}
        href={p.href}
        onClick={close}
        aria-current={here ? "page" : undefined}
        className={`flex min-h-11 w-full items-center gap-3 rounded-lg px-2.5 text-[15px] transition-colors ${here ? "bg-ink-4 font-semibold text-lime" : "text-bone hover:bg-ink-4/55"}`}
      >
        <DeskIcon name={p.icon} />
        {p.label}
        {p.icon === "queue" && needsReview > 0 && (
          <span className="ml-auto font-mono text-[13px] font-normal text-faint tnum">
            {needsReview}
            <span className="sr-only"> need review</span>
          </span>
        )}
      </Link>
    );
  }

  return (
    <>
      {open && <div aria-hidden onClick={close} className="fixed inset-0 z-[55] bg-black/50 max-tab:hidden lg:hidden" />}
      <aside
        ref={panel}
        id="desk-menu"
        data-desk-menu
        data-open={open ? "" : undefined}
        role={open ? "dialog" : undefined}
        aria-modal={open || undefined}
        aria-label={open ? "Menu" : undefined}
        className="desk-look fixed inset-y-0 left-0 z-[56] flex w-[272px] flex-col gap-0.5 overflow-y-auto overscroll-contain border-r border-line bg-ink-2 px-2.5 pb-[max(1.5rem,env(safe-area-inset-bottom))] pl-[max(0.625rem,env(safe-area-inset-left))] pt-[max(1.125rem,env(safe-area-inset-top))] max-tab:hidden lg:relative lg:z-auto lg:h-[calc(100dvh-var(--preview-strip,0px))] lg:w-[248px]"
      >
        <Logo href="/" className="min-h-11 shrink-0 px-2" />
        <nav aria-label="Main" className="flex flex-col gap-0.5">
          {placesFor(canSend).map((p) => menuLink(p, p.here(path)))}
        </nav>
        <nav aria-label="More" className="flex flex-col gap-0.5">
          {morePlacesFor(canViewAnalytics).map((p) => menuLink(p, path === p.href || path.startsWith(`${p.href}/`)))}
        </nav>
        {notice && (
          <Link href={notice.href} onClick={close} className="mt-1.5 flex min-h-11 shrink-0 items-start gap-3 rounded-lg px-2.5 py-2.5 text-[13px] leading-snug text-mute transition-colors hover:bg-ink-4/55">
            <DeskIcon name={notice.icon} className={`size-5 ${notice.tone}`} />
            <span className="min-w-0 flex-1 wrap-anywhere">{notice.text}</span>
          </Link>
        )}
        <Suspense>
          <Groups groups={groups} path={path} />
        </Suspense>
      </aside>
    </>
  );
}

function Groups({ groups, path }: { groups: Promise<MenuGroups>; path: string }) {
  const { callouts, projects } = use(groups);
  return (
    <>
      <Group label="Callouts" href="/dashboard/collections" items={callouts} path={path} />
      <Group label="Projects" href="/dashboard/collections?tab=projects" items={projects} path={path} />
    </>
  );
}

/** Up to five callouts or projects; the group's name opens its own tab on Collections. */
function Group({ label, href, items, path }: { label: string; href: string; items: MenuItem[]; path: string }) {
  if (!items.length) return null;
  return (
    <nav aria-label={label} className="mt-1.5 flex flex-col gap-0.5">
      <Link href={href} onClick={close} className="flex min-h-11 w-full items-center rounded-lg px-2.5 text-[11px] font-bold uppercase tracking-[0.07em] text-mute hover:text-bone">
        {label}
      </Link>
      {items.map((x) => {
        const here = path === x.href;
        return (
          <Link key={x.id} href={x.href} onClick={close} aria-current={here ? "page" : undefined} className={`flex min-h-11 items-center gap-2.5 rounded-lg px-2.5 text-[14px] text-bone transition-colors ${here ? "bg-ink-4" : "hover:bg-ink-4/55"}`}>
            <DeskCover src={x.cover} name={x.name} />
            <span className="min-w-0 flex-1 truncate">{x.name}</span>
            {x.fresh > 0 && <span className="shrink-0 whitespace-nowrap rounded-[9px] bg-ink-4 px-2 py-px text-[12px] font-semibold tnum">{x.fresh} new</span>}
          </Link>
        );
      })}
    </nav>
  );
}
