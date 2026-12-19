"use client";

import Link from "next/link";
import { useEffect, useRef, useTransition } from "react";
import { useFocusTrap } from "@/components/useFocusTrap";
import type { Notice } from "@/lib/notifications";
import { markNotificationsRead } from "./actions/desk";
import { DESK_ICON_BUTTON, DeskIcon } from "./DeskLook";

/** "Today", "Yesterday", else the day, so a long list reads in stretches rather than one run of rows. */
function dayLabel(at: number) {
  const day = (t: number) => new Date(t).toDateString();
  const t = Date.now();
  if (day(at) === day(t)) return "Today";
  if (day(at) === day(t - 86_400_000)) return "Yesterday";
  return new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

/**
 * The bell's list. From 1024px it hangs under the bell; narrower, it is a sheet over the page (`sheet`). Opening it
 * marks everything as seen; the dots stay until the next visit.
 */
export function Notifications({ items, unread, onClose, sheet = false }: { items: Notice[]; unread: number; onClose: () => void; sheet?: boolean }) {
  const [, start] = useTransition();
  useEffect(() => {
    if (unread) start(() => markNotificationsRead());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const body = (
    <>
      <div className="sticky top-0 z-10 flex min-h-14 items-center justify-between gap-2 border-b border-line bg-ink-2 pl-4 pr-1.5">
        <p className="flex items-center gap-2 text-[17px] font-semibold">
          Notifications
          {unread > 0 && <span className="rounded-[9px] bg-ink-4 px-2 py-px text-[12px] font-semibold tnum">{unread} new</span>}
        </p>
        <button type="button" onClick={onClose} aria-label="Close notifications" className={DESK_ICON_BUTTON}>
          <DeskIcon name="x" />
        </button>
      </div>
      {items.length === 0 ? (
        <p className="px-4 py-10 text-center text-[15px] text-mute">You&apos;re all caught up. New tracks show up here.</p>
      ) : (
        <ul>
          {items.map((n, i) => (
            <li key={n.id} className="border-b border-line last:border-b-0">
              {dayLabel(n.at) !== (i > 0 ? dayLabel(items[i - 1].at) : null) && <p className="px-4 pb-1 pt-3 text-[11px] font-bold uppercase tracking-[0.07em] text-mute">{dayLabel(n.at)}</p>}
              <Link href={n.href} onClick={onClose} className="flex min-h-14 gap-3 px-4 py-2.5 transition-colors hover:bg-ink-4/55">
                <span aria-hidden className={`mt-2 size-2 shrink-0 rounded-full ${n.tone === "alert" ? "bg-danger" : n.unread ? "bg-(--color-lime)" : "bg-transparent"}`} />
                <span className="min-w-0">
                  <span className={`block text-[15px] ${n.unread ? "font-semibold text-bone" : "text-mute"}`}>
                    {n.title}
                    {n.unread && <span className="sr-only"> (new)</span>}
                  </span>
                  <span className="block truncate text-[13px] text-mute">{n.detail}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      <Link href="/dashboard/settings/notifications" onClick={onClose} className="flex min-h-12 items-center justify-center border-t border-line px-4 text-[14px] font-semibold text-mute transition-colors hover:text-bone">
        Email settings
      </Link>
    </>
  );
  if (sheet) return <Sheet onClose={onClose}>{body}</Sheet>;
  return (
    <div className="absolute right-0 top-full z-50 mt-2 max-h-[calc(100dvh-100px)] w-[400px] overflow-y-auto rounded-[14px] border border-line bg-ink-2 text-bone shadow-pop">{body}</div>
  );
}

/** Phones: up from the bottom edge. Tablets: a box in the middle. Clear of the notch and the home bar. */
function Sheet({ onClose, children }: { onClose: () => void; children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useFocusTrap(box);
  return (
    <div data-sheet className="desk-look fixed inset-0 z-[60] flex items-end justify-center bg-black/60 tab:items-center tab:p-4" onClick={onClose}>
      <div
        ref={box}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label="Notifications"
        onClick={(e) => e.stopPropagation()}
        className="max-h-[calc(92dvh-env(safe-area-inset-top))] w-full overflow-y-auto overscroll-contain rounded-t-[20px] border border-line bg-ink-2 pb-[env(safe-area-inset-bottom)] text-bone shadow-pop tab:max-w-[480px] tab:rounded-[18px] tab:pb-0"
      >
        {children}
      </div>
    </div>
  );
}
