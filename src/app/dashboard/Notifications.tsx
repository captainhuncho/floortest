"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useTransition } from "react";
import { useFocusTrap } from "@/components/useFocusTrap";
import { ago } from "@/lib/format";
import type { Notice } from "@/lib/notifications";
import { markNotificationsRead } from "./actions/desk";
import { DESK_CARD, DESK_LINK, DESK_ROW, DESK_ROW_HOVER, DeskCover, DeskIcon } from "./DeskLook";
import { hasTime, noticeWords } from "./noticeWords";

/**
 * The bell's list, a sheet over the page: up from the bottom edge on phones, a box in the middle from 600px. Opening it
 * marks everything as seen; the dots stay until the next visit.
 */
export function Notifications({ items, unread, onClose }: { items: Notice[]; unread: number; onClose: () => void }) {
  const [, start] = useTransition();
  const box = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useFocusTrap(box);
  useEffect(() => {
    if (unread) start(() => markNotificationsRead());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div data-sheet className="desk-look fixed inset-0 z-[60] flex items-end justify-center bg-black/60 tab:items-center tab:p-4" onClick={onClose}>
      <div
        ref={box}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(e) => e.stopPropagation()}
        className="max-h-[calc(92dvh-env(safe-area-inset-top))] w-full overflow-y-auto overscroll-contain rounded-t-[20px] border border-line bg-ink-2 px-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] text-bone shadow-pop tab:max-w-[480px] tab:rounded-[18px] tab:pb-5"
      >
        <div className="sticky top-0 z-10 mb-1.5 grid min-h-14 grid-cols-[1fr_auto_1fr] items-center bg-ink-2">
          <h2 id={titleId} className="col-start-2 text-[17px] font-semibold">
            Notifications
          </h2>
          <button type="button" onClick={onClose} className={`${DESK_LINK} min-w-11 justify-center justify-self-end`}>
            Done
          </button>
        </div>
        {items.length === 0 ? (
          <p className="py-5 text-[15px] text-mute">You&apos;re all caught up. New tracks show up here.</p>
        ) : (
          <ul className={DESK_CARD}>
            {items.map((n) => (
              <NoticeRow key={n.id} notice={n} onOpen={onClose} />
            ))}
          </ul>
        )}
        <Link href="/dashboard/settings/notifications" onClick={onClose} className={`${DESK_LINK} mt-1.5`}>
          Notification settings
        </Link>
      </div>
    </div>
  );
}

/** A track shows its letters (the list carries no covers); replies to approve an arrow; any other notice a bell, or a red mark for a warning. */
function NoticeRow({ notice: n, onOpen }: { notice: Notice; onOpen: () => void }) {
  const { name, line, track } = noticeWords(n);
  const alert = n.tone === "alert";
  // Warnings are read in full, however long the callout's name; other rows keep to one line each.
  return (
    <li className="border-t border-line first:border-t-0">
      <Link href={n.href} onClick={onOpen} className={`${DESK_ROW} ${DESK_ROW_HOVER}`}>
        {track ? (
          <DeskCover src={null} name={name} className="size-[38px] rounded-lg border border-line text-[12px]" />
        ) : n.id === "held" ? (
          <DeskIcon name="reply" className="size-6" />
        ) : (
          <span aria-hidden className={`grid size-[38px] shrink-0 place-items-center rounded-lg border border-line ${alert ? "text-danger" : "text-mute"}`}>
            <DeskIcon name={alert ? "info" : "bell"} />
          </span>
        )}
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2">
            <span className={`min-w-0 ${alert ? "break-words" : "truncate"} font-semibold`}>{name}</span>
            {n.unread && (
              <>
                <span aria-hidden className="size-2 shrink-0 rounded-full bg-(--color-lime)" />
                <span className="sr-only">(new)</span>
              </>
            )}
          </span>
          <span className={`${alert ? "block break-words" : "flex"} text-[14px] text-mute`}>
            <span className={alert ? "" : "truncate"}>{line}</span>
            {hasTime(n) && <span className="shrink-0 whitespace-pre"> · {ago(n.at)}</span>}
          </span>
        </span>
        <DeskIcon name="chev" className="size-[18px] text-faint" />
      </Link>
    </li>
  );
}
