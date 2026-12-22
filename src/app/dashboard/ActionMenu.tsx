"use client";

import Link from "next/link";
import { useEffect, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { DeskCover, DeskIcon, type DeskIconName } from "./DeskLook";

export type MenuItem = { label: string; icon: DeskIconName; /** A short second line. */ detail?: string; danger?: boolean; disabled?: boolean; /** One choice of several: a tick on the one that is on. */ checked?: boolean } & ({ run: () => void } | { href: string; /** A file, not a page. */ download?: boolean; /** A plain link: a file too, but the server may answer with words that say why not, and those must show as a page. */ plain?: boolean; run?: () => void });
/** An item, "-" for a thin line between groups, or a few words that aren't an item. */
export type MenuEntry = MenuItem | "-" | { words: string; tone?: "amber" };
/** The top of the sheet on phones. */
export type MenuHead = { title: string; line?: string; /** Left out when the thing has no cover (a person, a list). */ cover?: string | null };

const ITEM = "flex min-h-11 w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left text-[16px] text-bone hover:bg-(--desk-sec) focus-visible:bg-(--desk-sec) focus-visible:-outline-offset-2 disabled:opacity-45 md:text-[14px]";
const CHOICE = '[role^="menuitem"]:not([disabled])';
/** Between the menu and its button, and the edge of the window. */
const GAP = 6;
const EDGE = 8;

/** Lines only ever stand between two groups: none first, last or twice in a row. */
export function tidyLines(entries: MenuEntry[]): MenuEntry[] {
  return entries.filter((e, i) => e !== "-" || (entries.slice(0, i).some((x) => x !== "-") && i + 1 < entries.length && entries[i + 1] !== "-"));
}

/**
 * The one menu on the desk (owner, 20 Dec). On phones a sheet from the bottom with what it's for at the top; from 768px
 * a box beside its button that opens upwards or moves up rather than run off the window, and scrolls if it's still too
 * tall. Arrows, Home and End move through it, Tab and Escape close it, and the button gets focus back before anything
 * opens.
 */
export function ActionMenu({ label, head, entries, anchor, onClose }: { /** What a screen reader calls it. */ label: string; head: MenuHead; entries: MenuEntry[]; anchor: HTMLElement; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const close = () => {
    onClose();
    anchor.focus({ preventScroll: true });
  };

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    if (window.matchMedia("(min-width: 768px)").matches) {
      const b = anchor.getBoundingClientRect();
      const below = b.bottom + GAP;
      const fits = below + el.offsetHeight <= window.innerHeight - EDGE;
      el.style.top = `${Math.max(EDGE, fits ? below : Math.min(b.top - GAP - el.offsetHeight, window.innerHeight - EDGE - el.offsetHeight))}px`;
      el.style.left = `${Math.max(EDGE, Math.min(b.right, window.innerWidth - EDGE) - el.offsetWidth)}px`;
    }
    el.querySelector<HTMLElement>(CHOICE)?.focus({ preventScroll: true });
  }, [anchor]);

  // The button it hangs from moves away when the page scrolls or the window changes size.
  const shut = useRef(onClose);
  useEffect(() => {
    shut.current = onClose;
  });
  useEffect(() => {
    // Scroll and resize events can arrive after a menu opens at the new position.
    const start = anchor.getBoundingClientRect();
    const { innerWidth, innerHeight } = window;
    const away = (e: Event) => {
      if (e.target instanceof Node && box.current?.contains(e.target)) return;
      const now = anchor.getBoundingClientRect();
      if (anchor.isConnected && now.top === start.top && now.left === start.left &&
          window.innerWidth === innerWidth && window.innerHeight === innerHeight) return;
      shut.current();
    };
    window.addEventListener("scroll", away, true);
    window.addEventListener("resize", away);
    return () => {
      window.removeEventListener("scroll", away, true);
      window.removeEventListener("resize", away);
    };
  }, [anchor]);

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "Tab" || e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      return close();
    }
    const list = [...(box.current?.querySelectorAll<HTMLElement>(CHOICE) ?? [])];
    const at = list.indexOf(document.activeElement as HTMLElement);
    const to = { ArrowDown: (at + 1) % list.length, ArrowUp: at <= 0 ? list.length - 1 : at - 1, Home: 0, End: list.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    list[to]?.focus();
  };

  return createPortal(
    <div data-over-page className="desk-look fixed inset-0 z-[60]">
      <div aria-hidden onClick={close} className="absolute inset-0 max-md:bg-black/55" />
      <div
        ref={box}
        // A click on the head, a heading or a line keeps focus in here, so Escape and the arrows still work.
        tabIndex={-1}
        onKeyDown={onKey}
        className="desk-menu absolute inset-x-0 bottom-0 max-h-[calc(100dvh-max(20px,env(safe-area-inset-top)))] overflow-y-auto overscroll-contain rounded-t-[22px] border-t border-line bg-ink-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] text-bone shadow-[0_14px_40px_rgb(0_0_0/0.35)] outline-none md:inset-x-auto md:bottom-auto md:max-h-[calc(100dvh-16px)] md:w-[248px] md:rounded-[14px] md:border md:p-1.5"
      >
        <div className="border-b border-line pb-2 md:hidden">
          <span aria-hidden className="mx-auto mb-1 mt-2 block h-1 w-9 rounded-full bg-bone/30" />
          <div className="flex items-center gap-3 pl-1">
            {head.cover !== undefined && <DeskCover src={head.cover} name={head.title} className="size-11 rounded-lg text-[13px]" />}
            <div className="min-w-0 flex-1 py-1">
              <p className="line-clamp-2 text-[19px] font-bold leading-6 tracking-[-0.015em] [overflow-wrap:anywhere]">{head.title}</p>
              {head.line && <p className="truncate text-[14px] text-mute tnum">{head.line}</p>}
            </div>
            <button type="button" aria-label="Close" onClick={close} className="grid size-11 shrink-0 place-items-center rounded-full text-mute hover:bg-(--desk-sec) hover:text-bone">
              <DeskIcon name="x" />
            </button>
          </div>
        </div>
        <div role="menu" aria-label={label} className="max-md:pt-1.5">
          {tidyLines(entries).map((e, i) => (e === "-" ? <div key={i} role="separator" className="my-1.5 border-t border-line md:-mx-1.5" /> : "words" in e ? <p key={i} role="presentation" className={`px-2.5 pb-1 pt-2 text-[12px] font-semibold ${e.tone === "amber" ? "text-(--desk-amber)" : "text-mute"}`}>{e.words}</p> : <Item key={e.label} item={e} close={close} />))}
        </div>
      </div>
    </div>,
    document.getElementById("theme-root") ?? document.body,
  );
}

function Item({ item, close }: { item: MenuItem; close: () => void }) {
  const pick = () => {
    close();
    item.run?.();
  };
  const look = `${ITEM} ${item.danger ? "text-danger" : ""}`;
  const body = (
    <>
      <DeskIcon name={item.icon} className={item.danger ? "size-5" : `size-5 text-mute ${item.checked === false ? "invisible" : ""}`} />
      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        {item.label}
        {item.detail && <span className="block text-[13px] leading-snug text-mute md:text-[12px]">{item.detail}</span>}
      </span>
    </>
  );
  if (!("href" in item) || item.disabled)
    return (
      <button type="button" role={item.checked === undefined ? "menuitem" : "menuitemradio"} aria-checked={item.checked} tabIndex={-1} disabled={item.disabled} onClick={pick} className={look}>
        {body}
      </button>
    );
  // A page of the desk opens in place, so the music plays on; a file or an email address is a plain link.
  return item.download || item.plain || item.href.startsWith("mailto:") ? (
    <a role="menuitem" tabIndex={-1} href={item.href} download={item.download || undefined} onClick={pick} className={look}>
      {body}
    </a>
  ) : (
    <Link role="menuitem" tabIndex={-1} href={item.href} onClick={pick} className={look}>
      {body}
    </Link>
  );
}
