import Link from "next/link";
import { Icon } from "@/components/Kit";
import { fmtTime } from "@/lib/format";
import { FolderCover, ROUND } from "./FolderRow";
import { ShrinkingCover } from "./ShrinkingCover";

/** Total length as "1 h 04 min" or "12 min" (a track's own length stays m:ss). */
export function fmtLength(sec: number) {
  if (!sec) return "0 min";
  const m = Math.round(sec / 60);
  return m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")} min` : m ? `${m} min` : fmtTime(sec);
}

/** The one wide button on a folder page (Review N new on a callout). */
export const WIDE = "flex min-h-12 w-full items-center justify-center gap-2 rounded-[10px] bg-(--desk-sec) px-4 text-[15px] font-semibold text-bone transition-opacity hover:opacity-85";

/**
 * A folder's page, the same for a callout and a project (owner, 17 Nov: option 43): back and its tools across the top,
 * a big cover (option 57 I: the music, centred and shrinking with the scroll on phones, on the left from lg; it fades in over
 * 240ms, at once with Reduce Motion), the name in full, one or two lines of facts with shuffle and play at their right (20
 * Dec), one wide button, then what's in it. Prepare is the same
 * page (option 44): no back (it's a tab), a small label over the name, and its own cover made from the covers inside.
 */
export function FolderPage({ back, tools, covers = [], empty, cover, label, name, lines, play, action, children }: { back?: { href: string; label: string }; /** Link and ··· on the right of the top row. */ tools?: React.ReactNode; /** Up to four art URLs (FolderCover). */ covers?: string[]; /** Nothing inside: the dashed cover. */ empty?: boolean; /** Drawn in the cover's box instead of `covers` (Prepare's crate). */ cover?: React.ReactNode; /** A small line over the name (Prepare). */ label?: string; name: string; lines: React.ReactNode[]; /** Shuffle and play. */ play?: React.ReactNode; /** The wide button. */ action?: React.ReactNode; children: React.ReactNode }) {
  const box = "size-full rounded-[14px] motion-safe:animate-[badge-fade-in_240ms_ease-out]";
  return (
    <div className="page-gutter py-3 sm:py-6">
      <div className="mx-auto flex w-full min-w-0 max-w-6xl flex-col gap-3 sm:gap-4">
        {back && (
          <div className="-mx-2 flex items-center justify-between gap-2">
            <Link href={back.href} aria-label={`Back to ${back.label}`} className={ROUND}>
              <Icon name="chev" className="size-[18px] rotate-180" />
            </Link>
            <div className="flex items-center">{tools}</div>
          </div>
        )}
        <div className="flex flex-col gap-5 lg:grid lg:grid-cols-[180px_minmax(0,1fr)] lg:items-start lg:gap-8 min-[1180px]:grid-cols-[260px_minmax(0,1fr)]">
          <ShrinkingCover className="mx-auto aspect-square w-[min(288px,74vw,44dvh)] lg:sticky lg:top-4 lg:mx-0 lg:w-full">
          {cover ? (
            <span aria-hidden className={`block shrink-0 overflow-hidden border border-line bg-well ${box}`}>
              {cover}
            </span>
          ) : (
            <FolderCover covers={covers} empty={empty} eager className={box} />
          )}
          </ShrinkingCover>
          <div className="flex min-w-0 flex-col gap-4 sm:gap-5">
            <div>
              {label && <p className="mb-1 text-[13px] font-semibold text-mute">{label}</p>}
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
