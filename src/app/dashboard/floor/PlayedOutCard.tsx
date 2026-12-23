"use client";

import Link from "next/link";
import { useTransition } from "react";
import { skipPlayedOutPrompt } from "../actions/review";
import { DESK_CARD, DESK_EYE, DESK_PRIMARY, DESK_SECONDARY } from "../DeskLook";

/**
 * Monday and Tuesday on DJ desks: one question about last week's kept tracks. Answering closes it for the week.
 * `readOnly` (an admin's View as) leaves out "None this weekend", which would answer for the desk.
 */
export function PlayedOutCard({ titles, readOnly = false }: { titles: string[]; readOnly?: boolean }) {
  const [pending, start] = useTransition();
  const n = titles.length;
  return (
    <section aria-labelledby="po-h" className={`${DESK_CARD} flex flex-col gap-2 p-4`}>
      <p className={DESK_EYE}>After the weekend</p>
      <h2 id="po-h" className="text-[20px] font-bold leading-tight">Did any of these get played?</h2>
      <p className="break-words text-[14px] text-mute">
        {n} track{n === 1 ? "" : "s"} you kept last week
        {n <= 3 ? `: ${titles.join(", ")}` : `, starting with ${titles.slice(0, 2).join(", ")}`}. Tick the ones you played and each sender sees Played out.
      </p>
      <div className="mt-1.5 flex flex-wrap gap-3">
        <Link href="/dashboard/played-out" className={DESK_PRIMARY}>
          Mark what I played
        </Link>
        {!readOnly && (
          <button type="button" className={DESK_SECONDARY} disabled={pending} onClick={() => start(() => skipPlayedOutPrompt())}>
            {pending ? "Closing…" : "None this weekend"}
          </button>
        )}
      </div>
    </section>
  );
}
