"use client";

import { useRenderProbe } from "@/lib/render-probe";
import { useRouter } from "next/navigation";
// The router's own option for a full prefetch (typed in AppRouterInstance.prefetch); a plain prefetch of this dynamic
// page only loads the loading screen.
import { PrefetchKind } from "next/dist/client/components/router-reducer/router-reducer-types";
import { useCallback, useEffect, useTransition } from "react";
import { isTyping, usePlayer, type PlayerTrack } from "@/components/Player";
import { useToast } from "@/components/Toast";
import { inTurn } from "@/lib/in-turn";
import { decideTrack, undoDecision } from "./actions/review";
import { stored, useDeviceState } from "@/components/useBrowserValue";
import { useQueue, useStep, type Step } from "./review/QueueState";
import { isCharacterKey, overlayOpen, shortcutsOn } from "@/components/useShortcuts";
import { HeroFace, QueueHint, QueueToasts } from "./review/HeroCard";
import { TrackStepper } from "./review/TrackStepper";
import { useCardSwipe } from "./review/useCardSwipe";

/** Number keys jump through the track: 1 = a quarter in, 4 = near the end. */
const JUMPS: Record<string, number> = { "1": 0.25, "2": 0.5, "3": 0.75, "4": 0.9 };

type Props = {
  /** The More button (every other call on the track lives in its menu), set at the end of the line above the card. */
  children?: React.ReactNode;
  track: PlayerTrack & { decision: "kept" | "passed" | null };
  senderName: string;
  selfHref: string;
  next: Step;
  prev: Step;
  /** "3 of 11": where this track sits in the view. */
  position?: string | null;
  /** The card's second line ("Artist · for Collection") and third ("124 BPM · 8A · 7:03"). */
  sub: string | null;
  meta: string | null;
  art?: string | null;
  headingId: string;
};

/**
 * The Queue's hero block (direction D, owner 20 Nov): the track's place in the view and More, the hero card, the line
 * that holds the hint or a message, then Keep and Not for me. One decision, four ways to make it, all through the
 * same `decide`: swipe or drag the card (right Keep, left Not for me), K / X, or the two buttons. A tap or click on
 * the card plays or pauses in the mini and full players; nothing here plays by itself.
 */
export function DecisionRail({ track, selfHref, next, prev, position, sub, meta, art, headingId, children }: Props) {
  const router = useRouter();
  const player = usePlayer();
  useRenderProbe("DecisionRail");
  const toast = useToast();
  const [busy, start] = useTransition();
  // The hint shows until the first decision on this device (pick 2a).
  const [decided, setDecided] = useDeviceState(() => stored("ft:decided") === "1", true);

  const queue = useQueue();
  // Previous / next show at once from what the list knows (QueueState); the server's page follows.
  const step = useStep(track.id);

  // Next and previous also load in full while this track is open, so their details (message, sender, tags) are
  // already here when you move on instead of waiting on London. Loaded again whenever a decision refreshes the desk.
  const nextHref = next?.href ?? null;
  const prevHref = prev?.href ?? null;
  useEffect(() => {
    let live = true;
    const warm = (href: string) => router.prefetch(href, { kind: PrefetchKind.FULL, onInvalidate: () => live && warm(href) });
    if (nextHref) warm(nextHref);
    if (prevHref) warm(prevHref);
    return () => {
      live = false;
    };
  }, [nextHref, prevHref, router]);

  /** Another track's page in this same view. */
  const pageOf = useCallback(
    (id: number) => {
      const [path, query] = selfHref.split("?");
      const p = new URLSearchParams(query);
      p.set("t", String(id));
      return `${path}?${p}`;
    },
    [selfHref],
  );

  /**
   * Goes back to this track after a refused answer, the page and the music in one go. Not when the listener has decided
   * again, opened or played another track since, or left the Queue; a pause stays a pause.
   */
  const comeBack = useCallback(
    (act: number, was: { open: number | null; loaded: number | null; playing: boolean }, music: boolean) => {
      const now = queue?.now.current;
      if (!queue || !now || queue.acts.current !== act) return;
      const loaded = now.player.current?.id ?? null;
      // The answer's own page may already have this track open; that isn't the listener moving on.
      if ((now.open !== was.open && now.open !== track.id) || loaded !== was.loaded || (now.player.playing && !was.playing)) return;
      if (now.open !== track.id) queue.show(track);
      if (music && now.player.playing && loaded !== track.id) now.player.play(track);
      router.replace(selfHref, { scroll: false });
    },
    [queue, router, selfHref, track],
  );

  const decide = useCallback(
    (d: "kept" | "passed") => {
      if (busy) return;
      const act = queue ? ++queue.acts.current : 0;
      if (!decided) {
        setDecided(true);
        try {
          localStorage.setItem("ft:decided", "1");
        } catch {
          // Storage is off (private window): the hint comes back next visit, nothing else changes.
        }
      }
      const wasPlaying = player.current?.id === track.id && player.playing;
      const changes = track.decision !== d;
      // The screen moves on before the server answers: the decided track leaves the list and the next one is up.
      if (changes) queue?.leave(track.id, d);
      if (next) {
        queue?.show(next.track);
        if (wasPlaying) player.play(next.track);
        // Move to the next track's page first (usually already loaded, see above), then save: the decision's answer
        // carries the refreshed page for where we now are, so a decision is one trip to London instead of two.
        router.replace(next.href, { scroll: false });
      }
      if (!changes) return;
      start(async () => {
        const answer = inTurn(track.id, () => decideTrack(track.id, d)).catch(() => null);
        let prior = track.decision;
        let taken = false;
        const action = {
          label: "Undo",
          run: async () => {
            taken = true;
            // U can come before the answer itself is saved. If that is then refused, there is nothing left to undo.
            const undoing = inTurn(track.id, async () => {
              const token = await answer;
              return token && undoDecision(token);
            }).catch(() => false);
            // The track and the music are back on the tap (owner, 23 Dec); its page follows once the server has it.
            const was = queue?.now.current;
            if (queue) queue.acts.current++;
            queue?.settle(track.id);
            player.markDecision(track.id, prior);
            if (queue && was) {
              if (was.open !== track.id) queue.show(track);
              if (was.player.playing && was.player.current?.id !== track.id) was.player.play(track);
            }
            const undone = await undoing;
            // Null once the listener has left the Queue; another track open means they have moved on.
            const now = queue?.now.current;
            const here = !!now && now.open === track.id;
            if (undone || undone === null) {
              if (undone) toast.answered(track.id);
              if (here) router.replace(selfHref, { scroll: false });
              return !!undone;
            }
            player.markDecision(track.id, d);
            toast.show({ message: `Couldn't save that for “${track.title}”. Nothing changed. Try again.`, tone: "error", track: track.id });
            if (queue && was && !here) queue.wayBack.current.set(track, was);
            if (queue && was && here && was.open !== track.id) {
              // The track it left may have come from an Undo of its own that was refused just before: past that too.
              let to = was;
              for (let on = to.shown, past; on && (past = queue.wayBack.current.get(on)); on = to.shown) {
                queue.wayBack.current.delete(on);
                to = past;
              }
              queue.show(to.shown);
              // Its page may never have been asked for: an Undo asks only while its track is still on screen.
              if (to.shown) router.replace(pageOf(to.shown.id), { scroll: false });
              const before = to.player.current;
              if (was.player.playing && before && before.id !== track.id && now.player.playing && now.player.current?.id === track.id) now.player.play(before);
            }
            return false;
          },
        };
        const drop = toast.soon(action);
        const token = await answer;
        // Saved: the page that came back with the answer has the true list, so stop hiding the track ourselves.
        queue?.settle(track.id);
        if (!token) {
          // Not saved (the connection dropped, or an owner's or admin's call stands): say so and put this track back.
          drop();
          toast.show({ message: `Couldn't save that for “${track.title}”. Nothing changed. Try again.`, tone: "error", track: track.id });
          comeBack(act, { open: next?.track.id ?? track.id, loaded: wasPlaying && next ? next.track.id : (player.current?.id ?? null), playing: player.playing }, wasPlaying);
          return;
        }
        prior = token.prev.decision;
        // Taken back while it was being saved: its message would only offer the same Undo again.
        if (taken) return;
        // The player's own heart shows the same answer.
        player.markDecision(track.id, d);
        toast.show({ message: d === "kept" ? `“${track.title}” added to Prepare for set` : `Not for me: “${track.title}”`, action, track: track.id });
      });
    },
    [busy, player, track, toast, router, next, queue, decided, setDecided, comeBack, selfHref, pageOf],
  );
  const swipe = useCardSwipe(decide);
  const isCurrent = player.current?.id === track.id;
  const togglePlay = (e: React.MouseEvent) => {
    // The press that just ended was a drag or a scroll, not a tap. A key press (detail 0) is always meant.
    if (e.detail > 0 && swipe.moved()) return;
    if (isCurrent) player.toggle();
    else player.play(track);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (isTyping(e.target)) return;
      // A layer is open (Reply, More, a confirm): keys belong to it, never to the track behind.
      if (overlayOpen()) return;
      // Shift+↑ / Shift+↓ are the player's volume (Player.tsx), not a move between tracks.
      if (e.shiftKey && e.key.startsWith("Arrow")) return;
      // Settings → Account can switch the letter and number keys off; Space and the arrows stay.
      if (isCharacterKey(e) && !shortcutsOn()) return;
      const k = e.key.toLowerCase();
      // A swiped card is already on its way out with its own decision.
      if ((k === "k" || k === "x") && swipe.leaving()) return;
      if (k === "k") decide("kept");
      else if (k === "x") decide("passed");
      else if (k === "u") toast.undoLatest();
      else if ((k === "j" || e.key === "ArrowDown") && next) step(next);
      else if (e.key === "ArrowUp" && prev) step(prev);
      else if (e.key === "ArrowRight") player.seekBy(10);
      else if (e.key === "ArrowLeft") player.seekBy(-10);
      else if (k in JUMPS) {
        // 1–4: jump to 25 / 50 / 75 / 90% (straight to the drop). Starts the track first if it isn't playing.
        const f = JUMPS[k];
        if (player.current?.id === track.id) player.seek(f);
        else {
          player.play(track);
          setTimeout(() => player.seek(f), 250);
        }
      } else if (e.code === "Space") {
        if (e.target instanceof HTMLElement && e.target.closest("button, a, summary, [role=slider]")) return;
        if (player.current?.id === track.id) player.toggle();
        else player.play(track);
      } else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [decide, step, next, prev, player, toast, track, swipe]);

  const btn = "inline-flex min-h-12 items-center justify-center gap-2 whitespace-nowrap rounded-lg px-3 text-[15px] font-semibold transition-colors disabled:opacity-40";
  const key = "rounded-[5px] border border-current px-1.5 font-mono text-[10px] font-semibold opacity-55 [@media(pointer:coarse)]:hidden";
  return (
    <div data-player-keys className="flex flex-col gap-3">
      <div className="flex min-h-11 items-center justify-between gap-3">
        <p className="font-mono text-[15px] text-mute tnum">
          {position}
        </p>
        <div className="flex shrink-0 items-center gap-2">
          {/* Phones step from More and the list; wider screens keep the two arrows here too. */}
          <div className="max-md:hidden">
            <TrackStepper fromId={track.id} prev={prev} next={next} position={null} />
          </div>
          {children}
        </div>
      </div>

      <HeroFace cardRef={swipe.ref} headingId={headingId} title={track.title} sub={sub} meta={meta} art={art} playing={isCurrent && player.playing} onToggle={togglePlay} />

      <QueueToasts>{!decided ? <QueueHint /> : !next ? <p>Last track in this view.</p> : null}</QueueToasts>

      {/* Not for me on the left, Keep (the page's one main button) on the right, as the card swipes. */}
      <div className="grid grid-cols-2 gap-3" role="group" aria-label="Decision">
        <button
          type="button"
          onClick={() => swipe.leaving() || decide("passed")}
          disabled={busy}
          aria-pressed={track.decision === "passed"}
          aria-keyshortcuts="X"
          className={`${btn} border text-bone ${track.decision === "passed" ? "border-bone bg-bone/10" : "border-line-2 hover:border-mute"}`}
        >
          Not for me <kbd className={key}>X</kbd>
        </button>
        <button
          type="button"
          onClick={() => swipe.leaving() || decide("kept")}
          disabled={busy}
          aria-pressed={track.decision === "kept"}
          aria-keyshortcuts="K"
          className={`${btn} border border-transparent bg-(--desk-pri) text-(--desk-on-pri) hover:opacity-90`}
        >
          {track.decision === "kept" ? "Kept ✓" : "Keep"} <kbd className={key}>K</kbd>
        </button>
      </div>

      {/* One faint line; the full list of shortcuts opens from it. */}
      <details className="hidden text-center text-[11px] text-faint [@media(pointer:fine)]:block">
        <summary className="inline-flex min-h-8 w-fit cursor-pointer list-none items-center hover:text-mute [&::-webkit-details-marker]:hidden">
          Shortcuts
        </summary>
        <p className="mt-1 text-mute">
          K keep · X not for me · R reply · Space play · 1–4 jump to 25/50/75/90% · ←/→ 10s · ↑/↓ or J move · U undo · Shift+↑/↓ volume · M mute · media keys play, pause, next, previous
        </p>
      </details>
    </div>
  );
}
