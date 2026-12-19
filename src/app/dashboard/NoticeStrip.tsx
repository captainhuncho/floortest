"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { dismissNotice } from "./actions/desk";
import { DESK_COLUMN, DESK_ICON_BUTTON, DeskIcon } from "./DeskLook";

/**
 * Ops → Notices on the signed-in dashboard: one thin line under the top bar while a notice is live ("Short update
 * Sun 15 Nov, 02:00–02:20. Uploads pause for a few minutes."). Everything is printed as text. Closing is saved on the
 * server for the person (lib/site-notices), so a closed notice is never rendered again, on any device; a new one shows.
 */
export function NoticeStrip({ id, title, detail, href, when }: { id: number; title: string; detail: string; href: string; when: string }) {
  const [closed, setClosed] = useState(false);
  const [, start] = useTransition();
  if (closed) return null;
  return (
    <div className={`desk-look ${DESK_COLUMN} pb-4`}>
    <div role="status" className="flex items-center gap-3 rounded-xl border border-line bg-card py-1 pl-4 pr-1.5 text-[15px] leading-snug">
      <DeskIcon name="info" className="size-5" />
      <p className="min-w-0 flex-1 py-2">
        <span className="font-semibold">{title}</span> {when}.{detail && <span className="text-mute"> {detail}</span>}
        {href && (
          <>
            {" "}
            <Link href={href} className="font-medium underline underline-offset-4">
              More
            </Link>
          </>
        )}
      </p>
      <button
        type="button"
        aria-label="Close this notice"
        className={DESK_ICON_BUTTON}
        onClick={() => {
          // Hides at once; if the server couldn't save it, it comes back so the person can try again.
          setClosed(true);
          start(async () => {
            const saved = await dismissNotice(id).catch(() => false);
            if (!saved) setClosed(false);
          });
        }}
      >
        <DeskIcon name="x" />
      </button>
    </div>
    </div>
  );
}
