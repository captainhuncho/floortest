"use client";

import Link from "next/link";
import { useEffect, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { DeskIcon } from "../DeskLook";
import type { TrackAction, TrackItem } from "./trackItems";

const ITEM = "flex min-h-[50px] w-full items-center gap-3 rounded-lg px-3 text-left text-[16px] hover:bg-(--desk-sec) focus-visible:bg-(--desk-sec) focus-visible:-outline-offset-2 tab:min-h-11 tab:text-[15px]";
/** Between the menu and its button, and the edge of the window. */
const GAP = 6;
const EDGE = 8;

/**
 * The one ··· menu for a track, opened from a row, the playing panel or the phone's card: beside its button from 600px,
 * a sheet along the bottom on phones. Arrows, Home and End move through it, Tab and Escape close it, and the button gets
 * focus back before anything opens.
 */
export function TrackMenu({ title, items, anchor, onAct, onDownload, onClose }: { title: string; items: (TrackItem | string)[]; anchor: HTMLElement; onAct: (a: TrackAction) => void; onDownload: () => void; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const close = () => {
    onClose();
    anchor.focus({ preventScroll: true });
  };

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    if (window.matchMedia("(min-width: 600px)").matches) {
      const b = anchor.getBoundingClientRect();
      const below = b.bottom + GAP;
      const fits = below + el.offsetHeight <= window.innerHeight - EDGE;
      el.style.top = `${Math.max(EDGE, fits ? below : Math.min(b.top - GAP - el.offsetHeight, window.innerHeight - EDGE - el.offsetHeight))}px`;
      el.style.left = `${Math.max(EDGE, Math.min(b.right, window.innerWidth - EDGE) - el.offsetWidth)}px`;
    }
    el.querySelector<HTMLElement>('[role="menuitem"]')?.focus({ preventScroll: true });
  }, [anchor]);

  // The button it hangs from moves away when the page scrolls or the window changes size.
  const shut = useRef(onClose);
  useEffect(() => {
    shut.current = onClose;
  });
  useEffect(() => {
    const away = (e: Event) => {
      if (!(e.target instanceof Node && box.current?.contains(e.target))) shut.current();
    };
    window.addEventListener("scroll", away, true);
    window.addEventListener("resize", away);
    return () => {
      window.removeEventListener("scroll", away, true);
      window.removeEventListener("resize", away);
    };
  }, []);

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "Tab" || e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      return close();
    }
    const list = [...(box.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
    const at = list.indexOf(document.activeElement as HTMLElement);
    const to = { ArrowDown: (at + 1) % list.length, ArrowUp: at <= 0 ? list.length - 1 : at - 1, Home: 0, End: list.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    list[to]?.focus();
  };

  return createPortal(
    <div data-over-page className="desk-look fixed inset-0 z-[60]">
      <div aria-hidden onClick={close} className="absolute inset-0 max-tab:bg-black/55" />
      <div
        ref={box}
        role="menu"
        aria-label={`More for ${title}`}
        onKeyDown={onKey}
        className="absolute inset-x-2 bottom-[max(0.5rem,env(safe-area-inset-bottom))] max-h-[80dvh] overflow-y-auto overscroll-contain rounded-2xl border border-line bg-ink-4 p-[5px] text-bone shadow-[0_14px_40px_rgb(0_0_0/0.35)] tab:inset-x-auto tab:bottom-auto tab:max-h-[calc(100dvh-16px)] tab:w-max tab:min-w-56 tab:max-w-[290px] tab:rounded-xl"
      >
        {items.map((item) => {
          if (typeof item === "string")
            return (
              <p key={item} role="presentation" className="px-3 pb-1 pt-2.5 text-[12px] font-semibold text-mute">
                {item}
              </p>
            );
          const look = `${ITEM} ${item.danger ? "text-danger" : ""}`;
          const body = (
            <>
              <DeskIcon name={item.icon} className={item.danger ? "size-5" : "size-5 text-mute"} />
              <span className="min-w-0 break-words">{item.label}</span>
            </>
          );
          if ("href" in item) {
            const props = { role: "menuitem", tabIndex: -1, href: item.href, onClick: close, className: look };
            // A page of the desk opens in place, so the music plays on; a file is a plain download.
            return item.download ? (
              <a
                key={item.label}
                {...props}
                download
                onClick={() => {
                  close();
                  onDownload();
                }}
              >
                {body}
              </a>
            ) : (
              <Link key={item.label} {...props}>
                {body}
              </Link>
            );
          }
          return (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              tabIndex={-1}
              onClick={() => {
                close();
                onAct(item.act);
              }}
              className={look}
            >
              {body}
            </button>
          );
        })}
      </div>
    </div>,
    document.getElementById("theme-root") ?? document.body,
  );
}
