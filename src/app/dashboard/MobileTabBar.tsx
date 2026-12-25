"use client";

import Link from "next/link";
import { useNavPath } from "@/components/useNavPath";
import { useState } from "react";
import { DeskIcon } from "./DeskLook";
import { placesFor } from "./places";

/**
 * The Queue count. On first render it just shows; when the count changes while the page is open (a decision, a new
 * track), the old number rolls up and out as the new one rolls in (globals.css [data-roll]). The link reads the count
 * from sr-only text, not the rolling digits.
 */
function QueueBadge({ count }: { count: number }) {
  const [shown, setShown] = useState(count);
  const [roll, setRoll] = useState<{ from: number; n: number } | null>(null);
  if (shown !== count) {
    setShown(count);
    // Only a change between two numbers rolls; the badge appearing (0 → n) is the badge mounting, not a roll.
    setRoll(shown > 0 && count > 0 ? { from: shown, n: (roll?.n ?? 0) + 1 } : null);
  }
  if (!count) return null;
  return (
    <span className="absolute left-[calc(50%+7px)] top-[5px] grid min-w-4 overflow-hidden rounded-lg bg-(--desk-fill) px-[5px] text-center text-[10px] font-bold leading-4 text-(--desk-on-fill) tnum">
      <span className="sr-only">, {count} need review</span>
      {roll && (
        <span key={`out${roll.n}`} aria-hidden data-roll="out" className="[grid-area:1/1]" onAnimationEnd={() => setRoll(null)}>
          {roll.from}
        </span>
      )}
      <span key={`in${roll?.n ?? 0}`} aria-hidden data-roll={roll ? "in" : undefined} className="[grid-area:1/1]">
        {count}
      </span>
    </span>
  );
}

/**
 * Phones only (under 600px): the desk's five places, flat across the bottom of the screen with the small player above
 * (BottomPair.tsx). On a team desk members can't send as the account, so Send isn't there.
 */
export function MobileTabBar({ needsReview, canSend = false }: { needsReview: number; canSend?: boolean }) {
  const path = useNavPath();
  return (
    <nav
      aria-label="Main"
      data-tabbar
      className="pointer-events-auto flex border-t border-line bg-ink-2 pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] tab:hidden"
    >
      {placesFor(canSend).map((p) => {
        const here = p.here(path);
        return (
          <Link
            key={p.href}
            href={p.href}
            aria-current={here ? "page" : undefined}
            className={`relative flex min-h-14 min-w-11 flex-1 flex-col items-center justify-center gap-[3px] whitespace-nowrap text-[11px] leading-none ${here ? "font-semibold text-lime" : "text-mute"}`}
          >
            <DeskIcon name={p.icon} className="size-[23px]" />
            {p.label}
            {p.icon === "queue" && <QueueBadge count={needsReview} />}
          </Link>
        );
      })}
    </nav>
  );
}
