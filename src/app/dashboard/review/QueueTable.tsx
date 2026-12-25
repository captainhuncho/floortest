"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useTransition } from "react";
import { usePlayer, type PlayerTrack } from "@/components/Player";
import { useToast } from "@/components/Toast";
import { BATCH_MAX } from "@/lib/batch";
import type { Decision } from "@/lib/db";
import { fmtTime } from "@/lib/format";
import { toPlayer } from "@/lib/player-track";
import { useRenderProbe } from "@/lib/render-probe";
import { clearDecision, decideFolder, decideTrack, undoDecision } from "../actions/review";
import { shortlistTrack } from "../actions/team";
import { DESK_CARD, DESK_ICON_BUTTON, DESK_LINK, DeskBars, DeskCover, DeskIcon } from "../DeskLook";
import { age } from "../list/ListRows";
import { answered, droppedAnswers, onFreshList, savedAnswers, withReturned, withReturnedCounts, type Answers, type Returned } from "./answers";
import { PlayingPanel } from "./PlayingPanel";
import { QUEUE } from "./queueAddress";
import { QueueCard } from "./QueueCard";
import { downloadedWords, laterLast, nextSort, sortRows, SORTS, type QueueCan, type QueueRow, type Sort, type SortKey } from "./queueRow";
import { NONE_CHANGED, SelectBar } from "./SelectBar";
import { StatusTabs } from "./StatusTabs";
import { trackItems, type TrackAction } from "./trackItems";
import { ActionMenu } from "../ActionMenu";
import { TrackSheets, type CalloutChoice, type SheetKind } from "./TrackSheets";
import { useQueueKeys } from "./useQueueKeys";

type Status = "review" | "kept" | "passed" | "all";
type Props = {
  rows: QueueRow[];
  status: Status;
  tabs: { key: string; label: string; count: number; href: string }[];
  can: QueueCan;
  callouts: CalloutChoice[];
  /** A track the address names: opened and scrolled to when the list arrives. */
  linked: number | null;
  /** Filtered to the tracks waiting over a week: where "Show all" goes. */
  showAll: string | null;
  /** The desk has tracks at all: there is something to select. */
  selectable: boolean;
  /** Below 1024px, show the card instead of the list (QueueCard.tsx); where its List link goes. */
  cardFor?: string;
  /** What the list says when it has no rows. */
  children: React.ReactNode;
};

const COLUMNS = "lg:grid lg:gap-2.5 lg:pl-3.5 lg:pr-1.5";
const WIDE = `${COLUMNS} lg:grid-cols-[34px_minmax(0,1fr)_150px_48px_52px_60px_44px]`;
/** Beside the panel. Under 1280px the title has no room next to all seven, so GENRE, BPM and IN wait: see `few`. */
const BESIDE_PANEL = `${COLUMNS} lg:grid-cols-[34px_minmax(0,1fr)_48px_44px] xl:grid-cols-[34px_minmax(0,1fr)_120px_40px_48px_54px_44px]`;
const HEAD: Record<SortKey, string> = { title: "TITLE", genre: "GENRE", bpm: "BPM", time: "TIME" };
const BELOW_LAPTOP = "(width < 64rem)";
const FAILED = "Nothing changed. Try again.";

/** What was open and loaded when an answer was taken back or sent, to tell whether the listener has moved on since. */
type Place = { on: number | null; loaded: number | null; playing: boolean };
/** What an Undo moved away from, to go back to when it is refused: the track that was loaded and what followed it. */
type Left = Place & { track: PlayerTrack | null; upNext: PlayerTrack[] };

/**
 * The Review Queue's list (new design, 19 Dec): the tabs, then every track as a row you click to play. On a laptop it is
 * a table whose heads sort, and the playing track opens beside it (PlayingPanel); below 1024px each row is the cover, the
 * words and the length. Every other thing to do with a track is in its ··· menu. Decisions show at once and go back,
 * with a message, when the server says no.
 */
export function QueueTable({ rows, status, tabs, can, callouts, linked, showAll, selectable, cardFor, children }: Props) {
  useRenderProbe("QueueTable");
  const player = usePlayer();
  const toast = useToast();
  const [, start] = useTransition();
  const [sort, setSort] = useState<Sort>(null);
  const [later, setLater] = useState<number[]>([]);
  // Decisions made here that the server's list doesn't have yet.
  const [answers, setAnswers] = useState<Answers>({});
  const lastSave = useRef(0);
  /** Each track's newest save: an older one that fails leaves the player's heart alone. */
  const newest = useRef(new Map<number, number>());
  /** Each track's last answer or Undo on its way: the next answer on that track is sent after it, never past it. */
  const sending = useRef(new Map<number, Promise<unknown>>());
  const [picked, setPicked] = useState<ReadonlySet<number> | null>(null);
  const [menu, setMenu] = useState<{ id: number; anchor: HTMLElement } | null>(null);
  const [sheet, setSheet] = useState<{ id: number; kind: SheetKind | null } | null>(null);
  const list = useRef<HTMLDivElement>(null);

  // The track the panel shows and the keys act on: the linked one, then whatever this list last played or moved to.
  const playerId = player.current?.id ?? null;
  const [on, setOn] = useState<number | null>(linked ?? playerId);
  const [seen, setSeen] = useState({ rows, linked, playerId, playing: player.playing });
  if (seen.rows !== rows || seen.linked !== linked || seen.playerId !== playerId || seen.playing !== player.playing) {
    setSeen({ rows, linked, playerId, playing: player.playing });
    if (seen.rows !== rows) {
      setAnswers(onFreshList);
      if (picked) setPicked(new Set(rows.filter((r) => picked.has(r.id)).map((r) => r.id)));
    }
    if (linked && seen.linked !== linked) setOn(linked);
    // Also when the loaded track starts again from the player's own bar, with another one open here.
    else if (playerId && (seen.playerId !== playerId || (player.playing && !seen.playing))) setOn(playerId);
  }

  useEffect(() => {
    if (linked) list.current?.querySelector(`[data-row="${linked}"]`)?.scrollIntoView({ block: "center" });
  }, [linked]);

  /** The address of the list on screen: its tab, callout and search. */
  const listed = tabs.find((t) => t.key === status)?.href ?? status;
  const withBack = withReturned(rows, answers, listed);
  // A track decided out of this tab leaves the list at once, and one an Undo brings back is in it at once, both before
  // the server's own list arrives.
  const shown = sortRows(
    laterLast(
      withBack
        .filter((r) => !(r.id in answers) || status === "all" || (answers[r.id].decision ?? "review") === status)
        .map((r) => (r.id in answers ? { ...r, decision: answers[r.id].decision, mine: true } : r)),
      later,
    ),
    sort,
  );
  const fromQueue = (r: QueueRow) => ({ ...toPlayer(r), fromQueue: status });
  const queue = shown.map(fromQueue);
  /** What is open, loaded and listed right now, for an Undo pressed long after the render its message came from. */
  const live = useRef({ on, loaded: playerId, playing: player.playing, track: player.current, upNext: player.upNext, rows });
  /**
   * Tracks taken out of what follows, by the tab they were answered on, and whether its list has let them go yet. Seen
   * there again, they go back. Another tab listing the track says nothing: Kept and All show it because it is answered.
   */
  const out = useRef(new Map<string, { id: number; tab: Status; left: boolean }>());
  /** Answered tracks leave what the player goes on to, at once, so the music never lands on one. */
  const takeOut = (ids: number[]) => {
    for (const id of ids) out.current.set(`${status} ${id}`, { id, tab: status, left: false });
    player.leaveOut(ids);
  };
  /** An Undo that was refused, to put back what it moved. */
  const refused = useRef<(Left & { id: number; save: number }) | null>(null);
  /** A track on its way back into the list, after an Undo or a refused answer. `rows` is the list it wasn't in yet. */
  const back = useRef<(Place & { id: number; save: number; rows: QueueRow[]; music: boolean }) | null>(null);
  useEffect(() => {
    live.current = { on, loaded: playerId, playing: player.playing, track: player.current, upNext: player.upNext, rows };
    for (const [key, gone] of out.current) {
      if (gone.tab !== status) continue;
      const r = shown.find((x) => x.id === gone.id);
      if (!r) out.current.set(key, { ...gone, left: true });
      // An answered track opened by its link leads the list too: it isn't back on this tab.
      else if (gone.left && (r.decision ?? "review") === status) {
        out.current.delete(key);
        player.bringBack(fromQueue(r), shown.map((x) => x.id));
      }
    }
    // Not while this list still shows the refused answer: with two refused close together, the second can arrive before
    // the first is drawn, and the way back would be picked from a list that still has the track that is leaving.
    const f = refused.current && answers[refused.current.id]?.save === refused.current.save ? null : refused.current;
    if (f) refused.current = null;
    // Another track, or a press of Play since the Undo, stands.
    if (f && on === f.id && f.on !== f.id && playerId === (f.playing ? f.id : f.loaded) && (f.playing || !player.playing)) {
      // The track it left may have gone too, by an Undo of its own that was refused just before.
      const to = f.on === null ? null : (shown.find((r) => r.id === f.on) ?? shown.find((r) => !r.decision) ?? null);
      setOn(to?.id ?? null);
      const gone = f.track?.fromQueue === status && !shown.some((r) => r.id === f.loaded);
      const track = gone ? to && fromQueue(to) : f.track;
      if (track && player.playing && track.id !== playerId) player.play(track, queue.some((t) => t.id === track.id) ? queue : [track, ...f.upNext]);
    }
    const b = back.current;
    if (!b) return;
    const r = shown.find((x) => x.id === b.id);
    if (!r) {
      // The server's next list came without it (a search, someone else's answer): nothing to go back to.
      if (rows !== b.rows) back.current = null;
      return;
    }
    back.current = null;
    // A later decision, another track or a press of Play since then stands.
    if (lastSave.current !== b.save || on !== b.on || playerId !== b.loaded || (player.playing && !b.playing)) return;
    // The panel, the keys, the card and the music move in one go. Paused since then stays paused.
    setOn(r.id);
    // The keyboard too: left on the other row, Space would press that one.
    const row = (id: number | null) => list.current?.querySelector(`[data-row="${id}"]`);
    if (row(b.on)?.contains(document.activeElement)) row(r.id)?.querySelector("button")?.focus({ preventScroll: true });
    if (b.music && player.playing && playerId !== r.id) player.play(fromQueue(r), queue);
  });
  /** Goes back to a track once it is in the list again, unless the listener has moved on from `place` by then. */
  const comeBack = (id: number, save: number, place: Place, music: boolean) => {
    back.current = { ...place, id, save, music, rows: live.current.rows };
  };
  const at = shown.findIndex((r) => r.id === on);
  const current = at >= 0 ? shown[at] : null;
  // The card's pile: what still waits, oldest first as in Needs review, with Later at the end.
  const waiting = shown.filter((r) => !r.decision);
  const pile = status === "all" ? laterLast(waiting.toSorted((a, b) => a.createdAt - b.createdAt), later) : waiting;
  const card = cardFor ? (current ?? pile[0] ?? null) : null;
  /** What the keys act on: the open track, or the one on the card while the card is what shows. */
  const acting = () => current ?? (card && window.matchMedia(BELOW_LAPTOP).matches ? card : null);
  const isPlaying = (r: QueueRow) => playerId === r.id && player.playing;
  const panel = picked ? null : current;

  const show = (id: number) => {
    setOn(id);
    list.current?.querySelector(`[data-row="${id}"]`)?.scrollIntoView({ block: "nearest" });
  };
  const toggle = (r: QueueRow) => {
    setOn(r.id);
    if (playerId === r.id) player.toggle();
    else player.play(fromQueue(r), queue);
  };
  /** Moves on to another track, with the music if it was on. */
  const goTo = (r: QueueRow, playing: boolean, list = queue) => {
    show(r.id);
    if (playing) player.play(fromQueue(r), list);
  };
  /** Shows an answer at once, here and on the player's heart. Returns the number its save goes by. */
  const put = (ids: number[], d: Decision | null, returned?: Returned) => {
    const save = ++lastSave.current;
    setAnswers((all) => answered(all, ids, d, save, returned));
    for (const id of ids) {
      newest.current.set(id, save);
      player.markDecision(id, d);
    }
    if (status !== "all" && d !== (status === "review" ? null : status)) takeOut(ids);
    return save;
  };
  const saved = (save: number) => setAnswers((all) => savedAnswers(all, save));
  /** Takes back what `put` showed: the server's own rows count again. */
  const unput = (save: number, rs: Pick<QueueRow, "id" | "decision">[]) => {
    setAnswers((all) => droppedAnswers(all, save));
    for (const r of rs) if (newest.current.get(r.id) === save) player.markDecision(r.id, r.decision);
  };
  /** `track`: it was an answer (Keep, Not for me, Undo); the message goes once a later one on that track is saved. */
  const notSaved = (r: QueueRow, track?: number) => {
    toast.show({ message: `Couldn't save that for “${r.title}”. ${FAILED}`, tone: "error", track });
  };
  /** A track opened by its link leads the list even from another tab; once it is dealt with, the address lets it go. */
  const letGo = (r: QueueRow) => {
    if (linked !== r.id) return;
    const p = new URLSearchParams(window.location.search);
    p.delete("t");
    // The card came for that one track; the pile it goes on with is Needs review.
    if (cardFor && window.matchMedia(BELOW_LAPTOP).matches) p.delete("s");
    window.history.replaceState(null, "", `${QUEUE}?${p}`);
  };

  /** The waiting track that follows: down the list, or the next on the card's pile. */
  const after = (r: QueueRow) => {
    const list = cardFor && window.matchMedia(BELOW_LAPTOP).matches ? pile : shown;
    return list.slice(list.findIndex((x) => x.id === r.id) + 1).find((x) => !x.decision);
  };

  /** Focus on a row that is about to leave the list goes to the track that follows, or else the one before. */
  const keepFocus = (r: QueueRow, next?: QueueRow | null) => {
    const row = (id: number) => list.current?.querySelector(`[data-row="${id}"]`);
    if (status === "all" || !row(r.id)?.contains(document.activeElement)) return;
    const i = shown.findIndex((x) => x.id === r.id);
    const to = next ?? shown[i + 1] ?? shown[i - 1];
    if (to) row(to.id)?.querySelector("button")?.focus({ preventScroll: true });
  };

  const decide = (r: QueueRow, d: Decision) => {
    if (r.decision === d) return;
    // Only the open track's answer moves on: one given from another row's menu leaves the panel and the music alone.
    const open = acting()?.id === r.id;
    const leaves = status !== "all";
    const onCard = !!cardFor && window.matchMedia(BELOW_LAPTOP).matches;
    // After the last card the pile starts again at its first, so the music goes there too.
    const next = open ? ((r.decision ? null : after(r)) ?? (onCard && leaves ? pile.find((x) => x.id !== r.id) : null)) : null;
    const playing = isPlaying(r);
    const returned: Returned = { row: r, order: withBack.map((x) => x.id), list: listed, from: d };
    const save = put([r.id], d);
    letGo(r);
    keepFocus(r, next);
    if (next) goTo(next, playing, leaves ? queue.filter((t) => t.id !== r.id) : queue);
    start(async () => {
      const before = sending.current.get(r.id);
      const answer = (before ? before.then(() => decideTrack(r.id, d)) : decideTrack(r.id, d)).catch(() => null);
      sending.current.set(r.id, answer);
      let was = r.decision;
      let taken = false;
      const takeBack = async () => {
        taken = true;
        // The track is back on the tap and plays if music was on, whichever track that was (owner, 23 Dec). The
        // save runs behind it, and may have to wait for another answer's: the app sends one at a time.
        const { on, loaded, playing, track, upNext } = live.current;
        const undo = put([r.id], was, returned);
        comeBack(r.id, undo, { on, loaded, playing }, playing);
        // U can come before the answer itself is saved. If that is then refused, there is nothing left to undo.
        const token = await answer;
        if (!token) {
          unput(undo, [r]);
          return false;
        }
        const undone = await undoDecision(token).catch(() => false);
        if (undone) {
          saved(undo);
          toast.answered(r.id);
        } else {
          // Decided again since: that answer stands, with the list and the music as it left them.
          if (newest.current.get(r.id) === undo) {
            if (status !== "all") takeOut([r.id]);
            keepFocus(r, live.current.rows.find((x) => x.id === on) ?? next);
            refused.current = { id: r.id, save: undo, on, loaded, playing, track, upNext };
          }
          unput(undo, [{ id: r.id, decision: d }]);
          notSaved(r, r.id);
        }
        return undone;
      };
      const action = {
        label: "Undo",
        run: () => {
          const undone = takeBack();
          sending.current.set(r.id, undone);
          return undone;
        },
      };
      const drop = toast.soon(action);
      const token = await answer;
      // An owner's or admin's call stands against a member's.
      if (!token) {
        drop();
        unput(save, [r]);
        notSaved(r, r.id);
        // A late refusal must not interrupt a later decision, a manual track change or a pause.
        if (next && !taken) comeBack(r.id, save, { on: next.id, loaded: playing ? next.id : playerId, playing: player.playing }, playing);
        return;
      }
      was = token.prev.decision;
      saved(save);
      // Taken back while it was being saved: its message would only offer the same Undo again.
      if (!taken) toast.show({ message: `${r.title}: ${d === "kept" ? "Kept" : "Not for me"}`, line: { as: d, title: r.title }, action, track: r.id });
    });
  };

  /** Runs a change on the server, then says so; a failure, or a false from the server, says nothing changed. */
  const change = (r: QueueRow, run: () => Promise<unknown>, said: string, save = 0) =>
    start(async () => {
      const done = await run().catch(() => false);
      if (done === false) {
        if (save) unput(save, [r]);
        return notSaved(r, save ? r.id : undefined);
      }
      saved(save);
      toast.show({ message: said, track: save ? r.id : undefined });
    });

  const act = (r: QueueRow, a: TrackAction) => {
    if (a === "keep" || a === "pass") decide(r, a === "keep" ? "kept" : "passed");
    else if (a === "later") {
      const next = after(r);
      if (next && acting()?.id === r.id) goTo(next, isPlaying(r));
      setLater((l) => [...l.filter((id) => id !== r.id), r.id]);
      toast.show({ message: `${r.title}: Later` });
    } else if (a === "back") {
      const save = put([r.id], null);
      letGo(r);
      change(r, () => clearDecision(r.id), `${r.title} is back in Needs review`, save);
    } else if (a === "folderKeep" || a === "folderPass") {
      const d = a === "folderKeep" ? "kept" : "passed";
      const folder = r.folder;
      if (folder)
        start(async () => {
          const changed = await decideFolder(folder.id, d).catch(() => null);
          if (changed === null) return notSaved(r);
          if (changed && status === "review") takeOut(rows.filter((x) => x.folder?.id === folder.id && !x.decision).map((x) => x.id));
          toast.show({ message: changed ? `${folder.title}: ${d === "kept" ? "Kept" : "Not for me"}` : NONE_CHANGED });
        });
    } else if (a === "shortlist") change(r, () => shortlistTrack(r.id), r.shortlisted ? "Removed from shortlist" : "Shortlisted");
    else if (a === "copy") void copyLink(r);
    else setSheet({ id: r.id, kind: a });
  };

  const downloaded = (r: QueueRow) => toast.show({ message: downloadedWords(r) });

  const copyLink = async (r: QueueRow) => {
    try {
      await navigator.clipboard.writeText(new URL(`${QUEUE}?view=queue&s=all&t=${r.id}`, window.location.origin).href);
      toast.show({ message: "Link copied. It opens this track for people on this desk." });
    } catch {
      toast.show({ message: "Couldn't copy the link. Copy it from the address bar.", tone: "error" });
    }
  };

  const tick = (id: number) =>
    setPicked((s) => {
      const n = new Set(s);
      if (!n.delete(id) && n.size < BATCH_MAX) n.add(id);
      return n;
    });
  const all = shown.slice(0, BATCH_MAX).map((r) => r.id);

  const onOpen = (run: (r: QueueRow) => unknown) => {
    const r = acting();
    if (r) run(r);
  };
  useQueueKeys({
    leave: picked ? () => setPicked(null) : undefined,
    toggle: () => {
      const r = acting() ?? shown[0];
      if (r) toggle(r);
    },
    keep: () => onOpen((r) => decide(r, "kept")),
    pass: () => onOpen((r) => decide(r, "passed")),
    // A copy added from Projects has no one to reply to.
    reply: () => onOpen((r) => r.canReply !== false && setSheet({ id: r.id, kind: "reply" })),
    undo: () => void toast.undoLatest(),
    move: (by) => {
      const open = acting();
      const r = shown[open ? shown.indexOf(open) + by : 0];
      if (r) goTo(r, !!open && isPlaying(open));
    },
    seekBy: player.seekBy,
    jump: (to) => {
      const r = acting();
      if (!r) return;
      if (playerId === r.id) return player.seek(to);
      toggle(r);
      setTimeout(() => player.seek(to), 250);
    },
  });

  const menuRow = menu && shown.find((r) => r.id === menu.id);
  const sheetRow = sheet && (shown.find((r) => r.id === sheet.id) ?? rows.find((r) => r.id === sheet.id));
  const grid = panel ? BESIDE_PANEL : WIDE;
  /** On the cells that a small laptop has no room for beside the panel; the genre goes under the title, as on a phone. */
  const few = panel ? "max-xl:hidden" : "max-lg:hidden";

  return (
    <div data-player-keys data-queue-list>
      {cardFor && (
        <QueueCard
          row={card}
          next={pile.filter((r) => r.id !== card?.id)}
          later={later}
          playing={!!card && isPlaying(card)}
          listHref={cardFor}
          onToggle={() => card && toggle(card)}
          onDecide={(d) => card && decide(card, d)}
          onPick={(r) => (isPlaying(r) ? setOn(r.id) : toggle(r))}
          onDetails={() => card && setSheet({ id: card.id, kind: "details" })}
          onMenu={(anchor) => card && setMenu({ id: card.id, anchor })}
        >
          {children}
        </QueueCard>
      )}
      <div className={cardFor ? "max-lg:hidden" : ""}>
      <div className="mb-3 flex items-center gap-4 border-b border-line">
        <StatusTabs active={status} tabs={withReturnedCounts(tabs, rows, answers, listed)} />
        {selectable && (
          <button type="button" onClick={() => setPicked(picked ? null : new Set())} className="-mb-px inline-flex min-h-11 shrink-0 items-center text-[15px] font-semibold text-bone">
            {picked ? "Done" : "Select"}
          </button>
        )}
      </div>
      {showAll && (
        <p className="mb-3 flex items-center gap-3 text-mute">
          Waiting over a week
          <Link href={showAll} scroll={false} className={DESK_LINK}>
            Show all
          </Link>
        </p>
      )}
      {picked && (
        <SelectBar
          ids={[...picked]}
          copies={rows.filter((r) => picked.has(r.id) && r.canReply === false).length}
          callouts={callouts}
          canDelete={can.manage}
          onAll={() => setPicked(all.every((id) => picked.has(id)) ? new Set() : new Set(all))}
          onDone={() => setPicked(null)}
          onDecide={(d) => {
            const before = rows.filter((r) => picked.has(r.id));
            const save = put([...picked], d);
            return (all) => (all ? saved(save) : unput(save, before));
          }}
        />
      )}
      <div className={`review-list ${panel ? "lg:grid lg:grid-cols-[minmax(0,1fr)_320px] lg:items-start lg:gap-5" : ""}`}>
        <div>
          {shown.length === 0 ? (
            <div className={DESK_CARD}>{children}</div>
          ) : (
            <div ref={list} role="table" aria-label="Review Queue" className={DESK_CARD}>
              <div role="row" className={`${grid} h-[38px] items-center border-b border-line text-[12px] font-semibold tracking-[0.04em] text-mute max-lg:sr-only`}>
                <span role="columnheader" aria-label="Number">
                  #
                </span>
                {SORTS.map((key) => {
                  const way = sort?.key === key ? (sort.down ? "descending" : "ascending") : undefined;
                  return (
                    <span key={key} role="columnheader" aria-sort={way ?? "none"} className={`${key === "bpm" || key === "time" ? "text-right" : ""} ${panel && (key === "genre" || key === "bpm") ? "lg:max-xl:hidden" : ""}`}>
                      <button type="button" onClick={() => setSort(nextSort(sort, key))} aria-label={`Sort by ${key}`} className="inline-flex min-h-[38px] items-center gap-1 whitespace-nowrap hover:text-bone focus-visible:-outline-offset-2">
                        {HEAD[key]}
                        {way && <span aria-hidden>{way === "ascending" ? "↑" : "↓"}</span>}
                      </button>
                    </span>
                  );
                })}
                <span role="columnheader" className={`text-right ${panel ? "lg:max-xl:hidden" : ""}`}>
                  IN
                </span>
                <span role="columnheader" aria-label="More" />
              </div>
              {shown.map((r, i) => {
                const here = on === r.id;
                const loaded = playerId === r.id;
                const playing = isPlaying(r);
                const ticked = !!picked?.has(r.id);
                const last = later.includes(r.id) && !r.decision;
                return (
                  <div
                    key={r.id}
                    role="row"
                    data-row={r.id}
                    aria-current={here && !picked ? "true" : undefined}
                    className={`${grid} relative flex min-h-14 items-center gap-3 border-t border-line py-1.5 pl-3 pr-1 text-[14px] transition-colors first:border-t-0 lg:border-transparent lg:py-0 ${ticked ? "bg-ink-4" : `hover:bg-ink-4/45 ${panel?.id === r.id ? "lg:bg-ink-4" : ""}`}`}
                  >
                    <span role="cell" className={`font-mono text-[13px] text-mute tnum ${picked ? "" : "max-lg:hidden"}`}>
                      {picked ? (
                        <span aria-hidden className={`grid size-6 place-items-center rounded-full ${ticked ? "bg-(--desk-pri) text-(--desk-on-pri)" : "border-[1.5px] border-field"}`}>
                          {ticked && <DeskIcon name="check" className="size-[15px] [stroke-width:2.6]" />}
                        </span>
                      ) : loaded ? (
                        <DeskBars playing={playing} />
                      ) : (
                        i + 1
                      )}
                    </span>
                    <span role="cell" className="min-w-0 flex-1">
                      {/* The button's press area is the whole row; ··· sits over it. */}
                      <button
                        type="button"
                        role={picked ? "checkbox" : undefined}
                        aria-checked={picked ? ticked : undefined}
                        aria-label={`${picked ? "Select" : playing ? "Pause" : "Play"} ${r.title} by ${r.artist}${r.duplicateOf ? ", possible duplicate" : ""}`}
                        onClick={() => (picked ? tick(r.id) : toggle(r))}
                        className="flex w-full min-w-0 items-center gap-3 text-left before:absolute before:inset-0 before:content-[''] focus-visible:outline-none focus-visible:before:rounded-[6px] focus-visible:before:outline-2 focus-visible:before:-outline-offset-2 focus-visible:before:outline-bone"
                      >
                        <span className="relative shrink-0">
                          <DeskCover src={r.cover ?? null} name={r.title} className="size-[42px] rounded-md text-[12px] lg:size-[38px]" />
                          {/* Below 1024px there is no number to put the bars in place of. */}
                          {loaded && !picked && (
                            <span className="absolute inset-0 grid place-items-center rounded-md bg-[#0d0d0db0] lg:hidden">
                              <DeskBars playing={playing} className="text-white" />
                            </span>
                          )}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className={`flex items-center gap-2 text-[15px] font-semibold ${playing && !picked ? "text-lime" : "text-bone"}`}>
                            <span className="truncate">{r.title}</span>
                            {last && <span className="shrink-0 rounded-md bg-(--desk-sec) px-1.5 text-[12px] font-semibold text-mute">Later</span>}
                          </span>
                          <span className="block truncate text-[13px] text-mute">
                            {r.artist}
                            <span className={panel ? "xl:hidden" : "lg:hidden"}>{r.genre && ` · ${r.genre}`}</span>
                            {r.folder && ` · Folder ${r.folder.title}`}
                            {r.duplicateOf && <span className="text-danger"> · Possible duplicate</span>}
                          </span>
                        </span>
                      </button>
                    </span>
                    <span role="cell" className={`truncate text-mute ${few}`}>
                      {r.genre}
                    </span>
                    <span role="cell" className={`text-right font-mono text-mute tnum ${few}`}>
                      {r.bpm ? Math.round(r.bpm) : "–"}
                    </span>
                    <span role="cell" className="text-right font-mono text-mute tnum max-lg:text-[13px]">
                      {r.duration ? fmtTime(r.duration) : "–"}
                    </span>
                    <span role="cell" className={`text-right ${few}`}>
                      <span suppressHydrationWarning className={`inline-block rounded-[10px] px-2 py-0.5 text-[12px] font-semibold tnum ${here || r.decision ? "text-mute" : "bg-(--desk-fill) text-(--desk-on-fill)"}`}>
                        {age(r.createdAt)}
                      </span>
                    </span>
                    <span role="cell" className={picked ? "invisible" : ""}>
                      <button type="button" aria-haspopup="menu" aria-expanded={menu?.id === r.id} aria-label={`More for ${r.title}`} onClick={(e) => setMenu({ id: r.id, anchor: e.currentTarget })} className={DESK_ICON_BUTTON}>
                        <DeskIcon name="more" />
                      </button>
                    </span>
                  </div>
                );
              })}
            </div>
          )}
          {shown.length > 0 && (
            <p className="mt-3.5 text-[13px] text-faint max-lg:hidden">
              Click a track to play it. Space plays or pauses, K keeps, X is not for me, R replies. U undoes, 1 to 4 jump, left and right move 10 seconds.
            </p>
          )}
        </div>
        {panel && (
          <PlayingPanel
            row={panel}
            playing={isPlaying(panel)}
            onToggle={() => toggle(panel)}
            onDecide={(d) => decide(panel, d)}
            onSheet={(kind) => setSheet({ id: panel.id, kind })}
            onDownload={() => downloaded(panel)}
            onClose={() => setOn(null)}
          />
        )}
      </div>
      </div>
      {menu && menuRow && (
        <ActionMenu
          label={`More for ${menuRow.title}`}
          head={{ title: menuRow.title, line: [menuRow.artist, menuRow.duration ? fmtTime(menuRow.duration) : null].filter(Boolean).join(" · "), cover: menuRow.cover ?? null }}
          entries={trackItems(menuRow, can, callouts.length).map((i) => {
            if (i === "-") return i;
            if (typeof i === "string") return { words: i };
            if ("act" in i) return { ...i, run: () => act(menuRow, i.act) };
            return i.download ? { ...i, run: () => downloaded(menuRow) } : i;
          })}
          anchor={menu.anchor}
          onClose={() => setMenu(null)}
        />
      )}
      {sheetRow && <TrackSheets key={sheetRow.id} row={sheetRow} open={sheet.kind} onClose={() => setSheet((s) => s && { ...s, kind: null })} can={can} callouts={callouts} />}
    </div>
  );
}
