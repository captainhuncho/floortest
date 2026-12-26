"use client";

import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { isTyping, usePlayer, type PlayerTrack } from "@/components/Player";
import { useToast } from "@/components/Toast";
import { overlayOpen, shortcutsOn } from "@/components/useShortcuts";
import { fmtTime } from "@/lib/format";
import { HeroFace, QueueToasts } from "./HeroCard";

/**
 * The Review Queue answers a tap at once (owner, 28 Oct: "slow to respond to clicks"). Opening a track or deciding
 * one still asks the server for the full page (about 0.5–1 s from West Africa to London; once for a decision, which
 * moves to the next track's page first and saves after, so the answer carries that page), but
 * the screen no longer waits for it: the list already knows each track's title, artist and waveform, so the picked
 * or next track shows straight away and its details (message, sender, tags) fill in when the server answers.
 */

/** What the list already knows about a track: enough to show it while the server sends the rest. */
export type Glimpse = PlayerTrack & { genre?: string | null; bpm?: number | null };
type Decision = "kept" | "passed";

type Queue = {
  /** The track on screen ahead of the server, or null when the server's panel is current. */
  shown: Glimpse | null;
  /** Null goes back to the server's panel. */
  show: (t: Glimpse | null) => void;
  /** Tracks just decided out of this tab, hidden from the list until the server has answered the decision. */
  gone: ReadonlySet<number>;
  leave: (id: number, decision: Decision) => void;
  /** The server answered the decision (saved, or failed): the list on screen is the truth again for this track. */
  settle: (id: number) => void;
  /** What is open and loaded right now, for an Undo pressed long after its message appeared; null once the page is left. */
  now: { current: Place | null };
  /** Goes up with every decision and Undo: only the latest one may move the page and the music. */
  acts: { current: number };
  /** Where a track shown by an Undo that was then refused came from: a later refusal passes through it to there. */
  wayBack: { current: WeakMap<Glimpse, Place> };
};
type Place = { open: number | null; shown: Glimpse | null; player: ReturnType<typeof usePlayer> };

const QueueCtx = createContext<Queue | null>(null);

/** Null outside the Review Queue, so the list and the decision rail work the same anywhere else. */
export const useQueue = () => useContext(QueueCtx);

/** A neighbouring track in the list: where it lives and what the list already knows about it. */
export type Step = { href: string; track: Glimpse } | null;

/**
 * Moves to the previous or next track (the arrows, More, the arrow keys): shows it at once, keeps the music going if the
 * track being left was playing, and asks the server for its page.
 */
export function useStep(fromId: number) {
  const queue = useQueue();
  const router = useRouter();
  const player = usePlayer();
  return useCallback(
    (to: Step) => {
      if (!to) return;
      const wasPlaying = player.current?.id === fromId && player.playing;
      queue?.show(to.track);
      if (wasPlaying) player.play(to.track);
      router.replace(to.href, { scroll: false });
    },
    [fromId, queue, router, player],
  );
}

/** Whether a decision takes the track out of the tab on screen (Needs review, Kept, Not for me; All keeps everything). */
function leavesTab(status: string, d: Decision) {
  return status === "review" || (status === "kept" && d === "passed") || (status === "passed" && d === "kept");
}

export function QueueState({ servedId, status, children }: { servedId: number | null; status: string; children: React.ReactNode }) {
  const [shown, setShown] = useState<Glimpse | null>(null);
  const [gone, setGone] = useState<ReadonlySet<number>>(() => new Set());
  // Once a page from the server shows the track on screen, the stand-in steps aside. (A quicker second tap keeps its
  // own track on screen until that one arrives.) A decided track stays hidden until its decision is answered: the
  // next track's page is often one loaded before the decision, whose list still has it.
  const [served, setServed] = useState(servedId);
  const player = usePlayer();
  const now = useRef<Place | null>(null);
  const acts = useRef(0);
  const wayBack = useRef(new WeakMap<Glimpse, Place>());
  useEffect(() => {
    now.current = { open: shown?.id ?? servedId, shown, player };
    return () => {
      now.current = null;
    };
  }, [shown, servedId, player]);
  // A message can still offer "Undo (U)" while no track's own page is on screen: under the stand-in, or with nothing
  // left ("Queue is clear", an empty tab). DecisionRail, which has the keys, isn't there then, so U works from here.
  // K, X and the keys that move between tracks wait for a track's page, like the two buttons.
  const toast = useToast();
  const noPage = servedId === null || (!!shown && shown.id !== servedId);
  useEffect(() => {
    if (!noPage) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target) || overlayOpen()) return;
      if (e.key.toLowerCase() !== "u" || !shortcutsOn()) return;
      toast.undoLatest();
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [noPage, toast]);
  if (served !== servedId) {
    setServed(servedId);
    if (!shown || shown.id === servedId) setShown(null);
  }
  const value: Queue = {
    shown,
    show: setShown,
    gone,
    now,
    acts,
    wayBack,
    leave: (id, d) => {
      if (leavesTab(status, d)) setGone((g) => new Set(g).add(id));
    },
    settle: (id) =>
      setGone((g) => {
        if (!g.has(id)) return g;
        const rest = new Set(g);
        rest.delete(id);
        return rest;
      }),
  };
  return <QueueCtx.Provider value={value}>{children}</QueueCtx.Provider>;
}

/**
 * The server's review panel, or the picked track at once while the server is still answering. The stand-in keeps the
 * height of the panel it replaces (owner, 18 Nov: "the whole Review Queue UI jumps when I click on a song"): a shorter
 * card pulled the list up under the finger, and on a phone the page scrolled, until the full panel came back.
 */
export function ShownPanel({ servedId, children }: { servedId: number; children: React.ReactNode }) {
  const shown = useQueue()?.shown;
  const player = usePlayer();
  const box = useRef<HTMLDivElement>(null);
  const height = useRef(0);
  const standIn = !!shown && shown.id !== servedId;
  // Track the real panel's height while it is on screen (it grows when Details opens); the stand-in holds that space,
  // set before paint.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    if (standIn) {
      el.style.minHeight = height.current ? `${height.current}px` : "";
      return;
    }
    el.style.minHeight = "";
    height.current = el.offsetHeight;
    const watch = new ResizeObserver(() => (height.current = el.offsetHeight));
    watch.observe(el);
    return () => watch.disconnect();
  }, [standIn]);
  if (!standIn) return <div ref={box}>{children}</div>;
  const meta = [shown.bpm && `${Math.round(shown.bpm)} BPM`, shown.duration && fmtTime(shown.duration)].filter(Boolean).join(" · ") || null;
  const isCurrent = player.current?.id === shown.id;
  const btn = "inline-flex min-h-12 items-center justify-center rounded-lg border text-[15px] font-semibold opacity-40";
  // The same column, card and lines as the server's panel (DecisionRail), so nothing moves when it arrives a moment
  // later. The card already plays and pauses; the two buttons wait for the track's own page.
  return (
    <div ref={box} aria-busy="true">
      <section aria-label={shown.title} className="mx-auto flex w-full flex-col gap-3 md:max-w-[520px]">
        <div className="min-h-11" />
        <HeroFace title={shown.title} sub={shown.artist || null} meta={meta} playing={isCurrent && player.playing} onToggle={() => (isCurrent ? player.toggle() : player.play(shown))} />
        <QueueToasts />
        <div className="grid grid-cols-2 gap-3" aria-hidden="true">
          <span className={`${btn} border-line-2 text-bone`}>Not for me</span>
          <span className={`${btn} border-transparent bg-(--desk-pri) text-(--desk-on-pri)`}>Keep</span>
        </div>
      </section>
    </div>
  );
}
