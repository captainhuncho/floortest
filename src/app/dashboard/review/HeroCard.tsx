"use client";

import { useEffect, useRef, useState } from "react";
import { PAGE_HOST, useToast, useToastHost } from "@/components/Toast";

type FaceProps = {
  title: string;
  /** "Artist · for Collection". */
  sub: string | null;
  /** "124 BPM · 8A · 7:03". */
  meta: string | null;
  /** The sender's artwork, when there is some: it fills the card behind the words. */
  art?: string | null;
  playing: boolean;
  onToggle: (e: React.MouseEvent) => void;
  headingId?: string;
  cardRef?: React.Ref<HTMLDivElement>;
};

/**
 * The Queue's hero card (direction D, owner 20 Nov): one track, its title large, no play button and no waveform. The
 * whole card is the play button: a tap or click plays or pauses in the mini and full players. While it plays the edge
 * turns lime and the tag says Playing; otherwise the tag says how to start it. Nothing plays by itself.
 *
 * The same face draws the server's card (DecisionRail) and the stand-in shown while the next track loads (QueueState),
 * so nothing moves when one replaces the other.
 */
export function HeroFace({ title, sub, meta, art, playing, onToggle, headingId, cardRef }: FaceProps) {
  // Over artwork the words sit on a dark scrim, so they stay light in Day mode too.
  const words = art ? "text-white" : "text-bone";
  const quiet = art ? "text-white/75" : "text-mute";
  return (
    <div
      ref={cardRef}
      data-hero-card
      data-playing={playing ? "" : undefined}
      className={`queue-hero-card relative overflow-hidden rounded-2xl border-2 bg-card ${playing ? "border-lime" : "border-line"}`}
    >
      {art && (
        <>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={art} alt="" draggable={false} className="absolute inset-0 size-full object-cover" />
          <div aria-hidden className="absolute inset-0 bg-linear-to-t from-black/85 via-black/45 to-black/25" />
        </>
      )}
      <p aria-hidden data-hero-tag className="absolute right-3.5 top-3.5 flex min-h-8 items-center gap-2 rounded-lg border border-line bg-ink px-2.5 text-[13px] font-semibold">
        {playing ? (
          <>
            <span className="hero-bars flex h-3 items-end gap-[2px] text-lime">
              <i />
              <i />
              <i />
              <i />
            </span>
            <span className="text-lime">Playing</span>
          </>
        ) : (
          <span className="text-bone">
            <span className="[@media(pointer:fine)]:hidden">Tap to play</span>
            <span className="[@media(pointer:coarse)]:hidden">Click to play</span>
          </span>
        )}
      </p>
      {/* Shown by the drag (useCardSwipe sets data-swipe and --swipe on the card; globals.css "Queue hero"). */}
      <p aria-hidden data-stamp="kept" className="absolute left-3.5 top-3.5 flex min-h-8 items-center rounded-lg bg-bone px-2.5 text-[13px] font-semibold text-ink">
        ✓ Keep
      </p>
      <p aria-hidden data-stamp="passed" className="absolute right-3.5 top-3.5 flex min-h-8 items-center rounded-lg bg-bone px-2.5 text-[13px] font-semibold text-ink">
        Not for me
      </p>
      <div className="absolute inset-x-0 bottom-0 flex flex-col gap-1.5 p-5">
        <h2 id={headingId} className={`line-clamp-3 text-[30px] font-semibold leading-[1.1] tracking-[-0.025em] [overflow-wrap:anywhere] md:text-[32px] ${words}`}>
          {title}
        </h2>
        {sub && <p className={`line-clamp-2 text-[16px] leading-snug ${quiet}`}>{sub}</p>}
        {meta && <p className={`font-mono text-[13px] tnum ${quiet}`}>{meta}</p>}
      </div>
      <button
        type="button"
        data-card-play
        aria-label={playing ? `Pause ${title}` : `Play ${title}`}
        onClick={onToggle}
        className="absolute inset-0 rounded-[inherit] -outline-offset-4 [@media(hover:hover)]:hover:bg-bone/[0.03]"
      />
    </div>
  );
}

/**
 * The line between the card and the buttons. It holds the hint, and the Queue's messages are drawn here in its place
 * (owner's pick 1a: the undo toast sits above Keep and Not for me, on the Queue only), so an Undo is next to the
 * button that was just pressed. The space is always kept (two lines of message on a narrow phone), so the buttons don't move when a message comes or goes.
 *
 * Messages are only hosted here while this line is on screen, clear of the bars at the top and bottom. Scrolled away
 * (reading Details, picking from the list), they show at the bottom of the screen as on every other page. So do two or
 * three that make the line too tall for the screen, and they stay there until they have all gone.
 */
export function QueueToasts({ children }: { children?: React.ReactNode }) {
  const host = useToastHost(PAGE_HOST);
  const { toBottom } = useToast();
  const box = useRef<HTMLDivElement>(null);
  const [onScreen, setOnScreen] = useState(false);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    // The margins are the sticky top bar and, at the bottom, the tab bar with the mini player on it.
    let was = false;
    const watch = new IntersectionObserver(
      ([entry]) => {
        if (was && !entry.isIntersecting) toBottom();
        was = entry.isIntersecting;
        setOnScreen(was);
      },
      { rootMargin: "-76px 0px -140px 0px", threshold: 0.9 },
    );
    watch.observe(el);
    return () => watch.disconnect();
  }, [toBottom]);
  return (
    <div ref={box} data-queue-toasts className="grid min-h-18 items-center md:min-h-14 *:col-start-1 *:row-start-1">
      <div data-queue-hint className="text-center text-[13px] leading-snug text-mute">
        {children}
      </div>
      {onScreen && <div ref={host} className="min-w-0" />}
    </div>
  );
}

/** Shown until the first decision on this device (pick 2a): how the card works, in the words for the input in hand. */
export function QueueHint() {
  return (
    <p>
      <span className="[@media(pointer:fine)]:hidden">Tap to play or pause. Swipe right Keep, left Not for me.</span>
      <span className="[@media(pointer:coarse)]:hidden">Click the card to play or pause. Drag it, or press K for Keep and X for Not for me.</span>
    </p>
  );
}

/** "Queue is clear": takes back the last decision, the same undo as U and the message's own button. */
export function UndoLast() {
  const toast = useToast();
  return (
    <button
      type="button"
      onClick={() => void (toast.undoLatest() || toast.show({ message: "Nothing to undo." }))}
      className="inline-flex min-h-12 items-center justify-center rounded-lg border border-line-2 px-3 text-[15px] font-semibold text-bone transition-colors hover:border-mute"
    >
      Undo last decision
    </button>
  );
}
