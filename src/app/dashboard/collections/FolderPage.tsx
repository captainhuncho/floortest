import Link from "next/link";
import { Icon } from "@/components/Kit";
import { fmtTime } from "@/lib/format";
import { FolderCover } from "./FolderRow";
import { ShrinkingCover } from "./ShrinkingCover";

/** Total length as "1 h 04 min" or "12 min" (a track's own length stays m:ss). */
export function fmtLength(sec: number) {
  if (!sec) return "0 min";
  const m = Math.round(sec / 60);
  return m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")} min` : m ? `${m} min` : fmtTime(sec);
}

/** The one wide button on a folder page (Review N waiting on a callout). */
export const WIDE = "flex min-h-12 w-full items-center justify-center gap-2 rounded-[10px] bg-(--desk-sec) px-4 text-[15px] font-semibold text-bone transition-opacity hover:opacity-85";

/**
 * A folder's page, the same for a callout and a project (owner, 17 Nov: option 43; beside the tracks on tablets too, 21
 * Dec): back and its tools across the top, a big cover (option 57 I: the music; over the name on phones, where it shrinks
 * with the scroll, on the left from md; it fades in over 240ms, at once with Reduce Motion), the name in full, one or two
 * lines of facts with shuffle and play at their right (20 Dec), one wide button, then what's in it.
 */
export function FolderPage({ back, tools, covers, empty, name, lines, play, action, children }: { back: { href: string; label: string }; /** Link and ··· on the right of the top row. */ tools?: React.ReactNode; /** Up to four art URLs (FolderCover). */ covers: string[]; /** Nothing inside: the dashed cover. */ empty?: boolean; name: string; lines: React.ReactNode[]; /** Shuffle and play. */ play?: React.ReactNode; /** The wide button, and what stands before the list. */ action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="page-gutter py-3 sm:py-6">
      <div className="mx-auto flex w-full min-w-0 max-w-[1080px] flex-col gap-3 sm:gap-4 md:gap-6">
        <div className="-mx-2 flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center text-[14px] text-mute">
            <Link href={back.href} aria-label={`Back to ${back.label}`} className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-1.5 rounded-[10px] px-2 transition-colors hover:text-bone">
              <Icon name="chev" className="size-[18px] rotate-180" />
              <span className="max-md:hidden">{back.label}</span>
            </Link>
            <span aria-hidden className="truncate max-md:hidden">
              / {name}
            </span>
          </div>
          <div className="flex shrink-0 items-center">{tools}</div>
        </div>
        <div className="flex flex-col gap-5 md:grid md:grid-cols-[minmax(0,35fr)_minmax(0,60fr)] md:items-start md:gap-7 lg:grid-cols-[minmax(0,39fr)_minmax(0,56fr)] lg:gap-10">
          <ShrinkingCover className="mx-auto aspect-square w-[min(288px,74vw,44dvh)] md:sticky md:top-4 md:mx-0 md:w-full">
            <FolderCover covers={covers} empty={empty} eager className="size-full rounded-[16px] motion-safe:animate-[badge-fade-in_240ms_ease-out]" />
          </ShrinkingCover>
          <div className="flex min-w-0 flex-col gap-4 sm:gap-5">
            <div>
              <h1 className="text-[1.875rem] font-bold leading-[1.15] tracking-[-0.03em] text-bone [overflow-wrap:anywhere] lg:text-[2.125rem] min-[1180px]:text-[2.5rem]">{name}</h1>
              {/* At large text sizes the buttons move under the facts. */}
              <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-2">
                <div className="min-w-0 flex-[1_1_11rem]">
                  {lines.map((l, i) => (
                    <p key={i} className="text-[0.9375rem] leading-[1.45] text-mute tnum">
                      {l}
                    </p>
                  ))}
                </div>
                {play}
              </div>
            </div>
            {action}
            {/* On touch sizes every control in the lists below is at least 44px tall. */}
            <div className="contents max-lg:[&_a]:min-h-11 max-lg:[&_button]:min-h-11">{children}</div>
          </div>
        </div>
      </div>
    </div>
  );
}
