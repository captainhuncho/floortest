"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import { usePlayer, usePlayerTime } from "@/components/Player";
import { useToast, useToastLine } from "@/components/Toast";
import type { Decision } from "@/lib/db";
import { fmtTime } from "@/lib/format";
import { DESK_EYE, DESK_ICON_BUTTON, DESK_PRIMARY, DESK_SECONDARY, DeskCover, deskInitials, DeskIcon } from "../DeskLook";
import { linkShared } from "../link-shared";
import { linkCopied, linkNotCopied, type TeamDesk } from "../linkWords";
import { rememberView } from "../ViewToggle";
import { bigCover, type QueueRow } from "./queueRow";
import { useCardSwipe } from "./useCardSwipe";

type Props = {
  /** The track on the card; null when nothing is left to decide. */
  row: QueueRow | null;
  /** The waiting tracks after it. */
  next: QueueRow[];
  /** Tracks put off with Later. */
  later: readonly number[];
  playing: boolean;
  listHref: string;
  onToggle: () => void;
  onDecide: (d: Decision) => void;
  onPick: (r: QueueRow) => void;
  onDetails: () => void;
  onMenu: (anchor: HTMLElement) => void;
  /** What shows in place of the card when there is no track. */
  children: React.ReactNode;
};

/** How many waiting tracks Up next draws; the line over the card counts them all, and List shows them. */
const UP_NEXT = 30;

/**
 * The Queue below 1024px (new design, 19 Dec): one track at a time on a card. Tap its artwork to play, swipe right to
 * keep and left for not for me, or use the two round buttons; the waiting tracks follow under Up next. The list, its tabs
 * and its search are one tap away (QueueTable.tsx, which owns the decisions, the menu and the keys for both).
 */
export function QueueCard({ row, next, later, playing, listHref, onToggle, onDecide, onPick, onDetails, onMenu, children }: Props) {
  const top = useRef<HTMLDivElement>(null);
  const waiting = next.length + (row && !row.decision ? 1 : 0);
  const seconds = [row && !row.decision ? row : null, ...next].reduce((n, r) => n + (r?.duration ?? 0), 0);
  const pick = (r: QueueRow) => {
    onPick(r);
    top.current?.scrollIntoView({ block: "start" });
  };
  return (
    <div ref={top} data-queue-card className="mx-auto w-full max-w-[520px] scroll-mt-20 min-[664px]:pb-40 lg:hidden">
      <div className="flex min-h-11 items-center gap-3 text-[14px] text-mute">
        <WaitingLine>{waiting > 0 && `${waiting} waiting · ${Math.max(1, Math.round(seconds / 60))} min`}</WaitingLine>
        <Link href={listHref} onClick={() => rememberView("list")} className="inline-flex min-h-11 shrink-0 items-center gap-2 font-semibold text-bone">
          <DeskIcon name="list" className="size-[18px]" />
          List
        </Link>
      </div>
      {row ? <Card row={row} playing={playing} onToggle={onToggle} onDecide={onDecide} onDetails={onDetails} onMenu={onMenu} /> : children}
      {row && (
        <section aria-labelledby="up-next-h" className="mt-[22px]">
          <h2 id="up-next-h" className={DESK_EYE}>
            Up next
          </h2>
          {next.slice(0, UP_NEXT).map((r) => (
            <button key={r.id} type="button" onClick={() => pick(r)} aria-label={`Play ${r.title} by ${r.artist}`} className="flex min-h-14 w-full items-center gap-3 py-1.5 text-left">
              <DeskCover src={r.cover ?? null} name={r.title} className="size-[42px] rounded-md text-[12px]" />
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-2 text-[15px] font-semibold text-bone">
                  <span className="truncate">{r.title}</span>
                  {later.includes(r.id) && <span className="shrink-0 rounded-md bg-(--desk-sec) px-1.5 text-[12px] text-mute">Later</span>}
                </span>
                <span className="block truncate text-[13px] text-mute">{[r.artist, r.genre].filter(Boolean).join(" · ")}</span>
              </span>
              <span className="shrink-0 text-right font-mono text-[13px] leading-snug text-mute tnum">
                {r.bpm && <span className="block">{Math.round(r.bpm)}</span>}
                {r.duration && <span className="block">{fmtTime(r.duration)}</span>}
              </span>
            </button>
          ))}
          {next.length === 0 && <p className="py-3 text-[14px] text-mute">That is the last one.</p>}
        </section>
      )}
    </div>
  );
}

const ROUND = "grid size-11 place-items-center rounded-full border border-line bg-card text-bone min-[664px]:size-14 shadow-(--desk-shadow) aria-pressed:bg-(--desk-pri) aria-pressed:text-(--desk-on-pri)";

function Card({ row: r, playing, onToggle, onDecide, onDetails, onMenu }: Pick<Props, "onToggle" | "onDecide" | "onDetails" | "onMenu" | "playing"> & { row: QueueRow }) {
  const { current } = usePlayer();
  const loaded = current?.id === r.id;
  const { ref, moved, leaving } = useCardSwipe(onDecide);
  const decide = (d: Decision) => !leaving() && onDecide(d);
  return (
    <div className="relative">
      <article ref={ref} data-hero-card aria-label={`${r.title} by ${r.artist}`} className="queue-swipe relative overflow-hidden rounded-[14px] border border-line bg-card">
        <button type="button" data-card-play onClick={() => !moved() && onToggle()} aria-label={`${playing ? "Pause" : "Play"} ${r.title}`} className="relative block aspect-[1.4] w-full overflow-hidden bg-ink-4 focus-visible:-outline-offset-4">
          {r.cover ? (
            // eslint-disable-next-line @next/next/no-img-element -- our own checked link
            <img src={bigCover(r.cover)} alt="" draggable={false} className="size-full object-cover" />
          ) : (
            <span aria-hidden className="grid size-full place-items-center text-[64px] font-bold text-faint">
              {deskInitials(r.title)}
            </span>
          )}
          <span aria-hidden className="absolute bottom-3 left-3 rounded-lg bg-[#0d0d0dd9] px-[11px] py-[5px] text-[14px] font-semibold text-white">
            {playing ? <Clock /> : loaded ? "Paused" : "Tap to play"}
          </span>
          {loaded && <Progress length={r.duration ?? 0} />}
        </button>
        {/* Shown by the drag (useCardSwipe sets data-swipe and --swipe; globals.css "Queue card"). */}
        <span aria-hidden data-stamp="kept" className="absolute left-3 top-3 rounded-lg bg-bone px-[11px] py-[5px] text-[14px] font-semibold text-ink">
          Keep
        </span>
        <span aria-hidden data-stamp="passed" className="absolute right-3 top-3 rounded-lg bg-bone px-[11px] py-[5px] text-[14px] font-semibold text-ink">
          Not for me
        </span>
        <div className="flex items-center gap-2 py-3.5 pl-4 pr-1.5">
          {/* Keep the button untransformed on press. Scaling would pull its absolute hit area off the artist and title. */}
          <div className="relative min-w-0 flex-1">
            <p className={`${DESK_EYE} truncate`}>{r.artist}</p>
            <h2 className="line-clamp-3 text-[27px] font-bold leading-[1.15] tracking-[-0.02em] [overflow-wrap:anywhere]">{r.title}</h2>
            <button type="button" aria-haspopup="dialog" onClick={() => !moved() && onDetails()} className="scale-none! -mb-2.5 flex min-h-11 w-full items-center gap-1.5 text-left text-[14px] text-mute before:absolute before:-left-4 before:-top-3.5 before:bottom-0 before:right-0 before:content-[''] focus-visible:outline-none focus-visible:before:rounded-[6px] focus-visible:before:outline-2 focus-visible:before:-outline-offset-2 focus-visible:before:outline-bone">
              <span className="truncate">{[r.genre, r.sender].filter(Boolean).join(" · ")}</span>
              {r.bpm && <span className="shrink-0 font-mono tnum">{Math.round(r.bpm)} BPM</span>}
            </button>
          </div>
          <button type="button" aria-haspopup="menu" aria-label={`More for ${r.title}`} onClick={(e) => !moved() && onMenu(e.currentTarget)} className={DESK_ICON_BUTTON}>
            <DeskIcon name="more" />
          </button>
        </div>
      </article>
      {/* Beside the card, not in it: a press here never plays the track or starts a swipe. Placed by globals.css "queue-round". */}
      <div data-queue-round role="group" aria-label="Decision" className="queue-round z-1 flex gap-3 min-[664px]:z-30 min-[664px]:flex-col">
        <button type="button" onClick={() => decide("kept")} aria-label="Keep" aria-pressed={r.decision === "kept"} className={`${ROUND} max-[664px]:not-aria-pressed:text-lime`}>
          <DeskIcon name="check" className="size-5 min-[664px]:size-6" />
        </button>
        <button type="button" onClick={() => decide("passed")} aria-label="Not for me" aria-pressed={r.decision === "passed"} className={ROUND}>
          <DeskIcon name="x" className="size-5 min-[664px]:size-6" />
        </button>
      </div>
    </div>
  );
}

/**
 * The line over the card: how many wait and for how long, or, under 664px, the answer just given with its Undo in its
 * place (owner, 23 Dec). It keeps its height, so the card never moves. While it isn't fully in view its messages show at
 * the bottom of the screen, where every other message is (Toast.tsx).
 */
function WaitingLine({ children }: { children: React.ReactNode }) {
  const setLine = useToastLine();
  const place = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = place.current;
    if (!el) return;
    // The answered track's card, or what is left on the page after the last one.
    const focus = () => {
      const card = el.closest("[data-queue-card]");
      return card?.querySelector<HTMLElement>("[data-card-play]") ?? card?.querySelector<HTMLElement>("a") ?? null;
    };
    const watch = new IntersectionObserver(
      ([entry]) => setLine(entry.boundingClientRect.height ? { el, inView: entry.intersectionRatio >= WHOLE, focus } : null),
      { threshold: [0, WHOLE] },
    );
    watch.observe(el);
    return () => {
      watch.disconnect();
      setLine(null);
    };
  }, [setLine]);
  return (
    <div data-waiting-line className="relative flex min-h-11 min-w-0 flex-1 items-center">
      <p className="truncate tnum">{children}</p>
      <div ref={place} className="pointer-events-none absolute inset-0 min-[664px]:hidden" />
    </div>
  );
}
/** All of it in view, less a rounded pixel. */
const WHOLE = 0.98;

function Clock() {
  return <span className="font-mono tnum">{fmtTime(usePlayerTime())}</span>;
}

function Progress({ length }: { length: number }) {
  const time = usePlayerTime();
  return <span aria-hidden className="absolute inset-x-0 bottom-0 h-[3px] origin-left bg-white" style={{ transform: `scaleX(${length ? Math.min(1, time / length) : 0})` }} />;
}

/** Nothing left to decide: the two decided tabs, a tap away. */
export function DecidedLinks({ kept, passed }: { kept: string; passed: string }) {
  return (
    <div className="flex gap-2">
      <Link href={kept} className={DESK_SECONDARY}>
        Kept
      </Link>
      <Link href={passed} className={DESK_SECONDARY}>
        Not for me
      </Link>
    </div>
  );
}

/** A desk with no tracks: the same Share link as on the Floor. */
export function ShareLink({ link, desk }: { link: string; desk: TeamDesk }) {
  const toast = useToast();
  async function share() {
    try {
      if (navigator.share) await navigator.share({ title: "Send me your music", url: link });
      else {
        await navigator.clipboard.writeText(link);
        toast.show({ message: linkCopied(desk) });
      }
      linkShared();
    } catch (e) {
      // Closing the share sheet isn't an error worth saying anything about.
      if (!(e instanceof DOMException && e.name === "AbortError")) toast.show({ message: linkNotCopied(desk, link.replace(/^https?:\/\//, "")), tone: "error" });
    }
  }
  return (
    <button type="button" onClick={share} className={DESK_PRIMARY}>
      <DeskIcon name="share" />
      Share link
    </button>
  );
}
