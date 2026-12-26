"use client";

import { useRenderProbe } from "@/lib/render-probe";
import { decisionLabel } from "@/lib/statuses";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { isTyping, usePlayer } from "@/components/Player";
import { useToast } from "@/components/Toast";
import type { Decision } from "@/lib/db";
import { fmtTime } from "@/lib/format";
import { inTurn } from "@/lib/in-turn";
import { toPlayer } from "@/lib/player-track";
import { clearDecision, decideTrack, replyToSender, undoDecision } from "../actions/review";
import { REPLY_UNSURE } from "../ClientBits";
import { answered, droppedAnswers, onFreshList, savedAnswers, type Answers } from "../review/answers";
import { QuickReplies } from "../QuickReplies";
import { ReplyTemplates } from "../ReplyTemplates";
import { BatchBar } from "./BatchBar";
import { BATCH_MAX } from "@/lib/batch";
import { isCharacterKey, overlayOpen, shortcutsOn } from "@/components/useShortcuts";
import { ActionMenu, type MenuEntry } from "../ActionMenu";
import { MoreDots, ROUND } from "../collections/FolderRow";
import { downloadedWords } from "../review/queueRow";
import { LIST_ROW } from "../collections/folder-look";
import { DeskBars } from "../DeskLook";
import type { ProfileLink } from "@/lib/socials";

/** The quiet button in the list's head (Select / Done). */
const GHOST = "inline-flex min-h-9 items-center rounded-[10px] border border-line bg-well px-3 text-[12px] font-semibold text-bone transition hover:border-line-2 pointer-coarse:min-h-11";

export type ListRow = {
  id: number;
  title: string;
  artist: string;
  sender: string;
  senderId: number;
  senderEmail: string;
  senderVerified: boolean;
  meta: string[];
  mixLabel: string | null;
  duplicateOf: number | null;
  message: string;
  duration: number | null;
  peaks: number[] | null;
  decision: Decision | null;
  played: boolean;
  downloaded: boolean;
  /** False for a copy added from Projects (board #406): no sender, so no Reply. Missing means true. */
  canReply?: boolean;
  createdAt: number;
  /** The cover the players show for it (lib/covers.ts playerCover). */
  cover?: string | null;
  /** The callout whose page this list is on, for the full player's "Playing from". */
  from?: string;
  /** The callout it came in on, for the full player. */
  callout?: { name: string } | null;
  /** What the sender filled in, as label and value, for the Queue's Details (review/TrackSheets.tsx). */
  facts?: [string, string][];
  senderLinks?: ProfileLink[];
};

const JUMPS: Record<string, number> = { "1": 0.25, "2": 0.5, "3": 0.75, "4": 0.9 };

/** "2mo", "3d", "5h": the reference's compact age column. */
export function age(ts: number) {
  const m = Math.max(1, Math.round((Date.now() - ts) / 60000));
  if (m < 60) return `${m}m`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h`;
  const d = Math.round(h / 24);
  if (d < 30) return `${d}d`;
  const mo = Math.round(d / 30);
  return mo < 12 ? `${mo}mo` : `${Math.round(mo / 12)}y`;
}


/**
 * A callout's tracks, on its folder page (owner, 17 Nov; the look, 20 Dec): its place, name and artist, then where it
 * stands, its length and ···. Tapping a track plays it; tapping the current track pauses or resumes, like the review
 * queue (owner, 20 Nov). From a laptop's keyboard every key under the list works too.
 */
export function ListRows({ rows, collections = [] }: { rows: ListRow[]; collections?: { id: number; name: string }[] }) {
  const player = usePlayer();
  useRenderProbe("ListRows");
  const toast = useToast();
  const [selected, setSelected] = useState<number | null>(null);
  const [expanded, setExpanded] = useState<number | null>(null);
  // Goes up each time Reply, R or Enter asks for the open row's reply box, which puts the cursor there; Details sets it to 0.
  const [toReply, setToReply] = useState(0);
  const [menu, setMenu] = useState<{ id: number; anchor: HTMLElement } | null>(null);
  const [answers, setAnswers] = useState<Answers>({});
  const lastSave = useRef(0);
  const [, start] = useTransition();
  const queue = rows.map(toPlayer);
  const listRef = useRef<HTMLUListElement>(null);
  // Select mode: tick tracks, then act on them all at once from the batch bar.
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const toggle = (id: number) =>
    setPicked((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else if (n.size < BATCH_MAX) n.add(id);
      return n;
    });
  const allPicked = rows.length > 0 && rows.slice(0, BATCH_MAX).every((r) => picked.has(r.id));
  const stopPicking = () => (setPicking(false), setPicked(new Set()));

  // Server data wins once it arrives, except over an answer still being saved.
  const [rowsSeen, setRowsSeen] = useState(rows);
  if (rowsSeen !== rows) {
    setRowsSeen(rows);
    setAnswers(onFreshList);
  }

  const decisionOf = (r: ListRow) => (r.id in answers ? answers[r.id].decision : r.decision);

  const select = useCallback((id: number | null) => {
    setSelected(id);
    if (id) listRef.current?.querySelector<HTMLElement>(`[data-row="${id}"]`)?.scrollIntoView({ block: "nearest" });
  }, []);

  const decide = useCallback(
    (r: ListRow, d: Decision, advance: boolean) => {
      const current = r.id in answers ? answers[r.id].decision : r.decision;
      // Pressing the active decision again clears it (back to Needs review).
      const next = current === d ? null : d;
      const wasPlaying = player.current?.id === r.id && player.playing;
      // Shown at once; the player's own heart shows the same answer.
      const put = (shown: Decision | null) => {
        const save = ++lastSave.current;
        setAnswers((all) => answered(all, [r.id], shown, save));
        player.markDecision(r.id, shown);
        return save;
      };
      const save = put(next);
      // Refused, or it never arrived: the row and the player go back.
      const notSaved = (failed = save, before: Decision | null = current) => {
        setAnswers((all) => droppedAnswers(all, failed));
        player.markDecision(r.id, before);
        toast.show({ message: `Couldn't save that for “${r.title}”. Nothing changed. Try again.`, tone: "error" });
      };
      start(async () => {
        if (next === null) {
          if (!(await inTurn(r.id, () => clearDecision(r.id)).catch(() => false))) return notSaved();
          setAnswers((all) => savedAnswers(all, save));
          toast.show({ message: `“${r.title}” is back in Needs review` });
          return;
        }
        const token = await inTurn(r.id, () => decideTrack(r.id, next)).catch(() => null);
        if (!token) return notSaved();
        setAnswers((all) => savedAnswers(all, save));
        toast.show({
          message: `${next === "kept" ? `“${r.title}” added to Prepare for set` : `Not for me: “${r.title}”`}`,
          action: {
            label: "Undo",
            run: async () => {
              const undo = put(token.prev.decision);
              const undone = await inTurn(r.id, () => undoDecision(token)).catch(() => false);
              if (undone) setAnswers((all) => savedAnswers(all, undo));
              else notSaved(undo, next);
              return undone;
            },
          },
        });
      });
      if (advance) {
        const i = rows.findIndex((x) => x.id === r.id);
        const nextRow = rows[i + 1];
        if (nextRow) {
          select(nextRow.id);
          if (wasPlaying) player.play(toPlayer(nextRow), queue);
        }
      }
    },
    [answers, player, rows, queue, select, toast],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target) || overlayOpen()) return;
      // Shift+↑ / Shift+↓ are the player's volume (Player.tsx), not a move between tracks.
      if (e.shiftKey && e.key.startsWith("Arrow")) return;
      if (picking) {
        if (e.key === "Escape") {
          setPicking(false);
          setPicked(new Set());
        }
        return;
      }
      // Settings → Account can switch the letter and number keys off; Space, Enter and the arrows stay.
      if (isCharacterKey(e) && !shortcutsOn()) return;
      const i = rows.findIndex((r) => r.id === selected);
      const r = rows[i];
      const k = e.key.toLowerCase();
      if (e.key === "ArrowDown" || k === "j") select(rows[Math.min(rows.length - 1, i + 1)]?.id ?? rows[0].id);
      else if (e.key === "ArrowUp") select(rows[Math.max(0, i - 1)]?.id ?? rows[0].id);
      else if (k === "u") toast.undoLatest();
      else if (!r) return;
      else if (e.code === "Space") {
        if (e.target instanceof HTMLElement && e.target.closest("button, a, [role=slider]")) return;
        player.play(toPlayer(r), queue);
      } else if (k === "k") decide(r, "kept", true);
      else if (k === "x") decide(r, "passed", true);
      else if (k === "r" || e.key === "Enter") {
        // Enter on a focused button or link presses it (a row's play, Keep, a menu), like Space above.
        if (e.key === "Enter" && e.target instanceof HTMLElement && e.target.closest("button, a, [role=slider]")) return;
        // R is Reply: a copy added from Projects has no one to reply to (board #406). Enter still opens its details.
        if (k === "r" && r.canReply === false) return;
        setToReply((n) => n + 1);
        setExpanded((x) => (x === r.id && e.key === "Enter" ? null : r.id));
      }
      else if (k in JUMPS) {
        // 1–4: jump to 25 / 50 / 75 / 90% of the selected track (starts it if needed).
        if (player.current?.id === r.id) player.seek(JUMPS[k]);
        else {
          player.play(toPlayer(r), queue);
          setTimeout(() => player.seek(JUMPS[k]), 250);
        }
      } else if (e.key === "ArrowRight") player.seekBy(10);
      else if (e.key === "ArrowLeft") player.seekBy(-10);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [rows, selected, select, decide, player, queue, toast, picking]);

  // The open track in the Queue, where a phone listens and decides (owner, 30 Oct: phones scan here, decide there).
  const queueHref = (id: number) => `/dashboard/review?view=queue&s=all&t=${id}`;
  const openRow = (id: number, reply: boolean) => {
    setSelected(id);
    setToReply((n) => (reply ? n + 1 : 0));
    setExpanded(id);
  };
  const menuRow = menu && rows.find((r) => r.id === menu.id);
  const menuFor = (r: ListRow): MenuEntry[] => {
    const decision = decisionOf(r);
    return [
      { label: "Open in Queue", icon: "tray", href: queueHref(r.id) },
      "-",
      ...(decision === "kept" ? [] : [{ label: "Keep", icon: "check" as const, run: () => decide(r, "kept", false) }]),
      ...(decision === "passed" ? [] : [{ label: "Not for me", icon: "x" as const, run: () => decide(r, "passed", false) }]),
      ...(decision ? [{ label: "Back to Needs review", icon: "queue" as const, run: () => decide(r, decision, false) }] : []),
      "-",
      ...(r.canReply === false ? [] : [{ label: `Reply to ${r.sender}`, icon: "reply" as const, run: () => openRow(r.id, true) }]),
      { label: "Download", icon: "dl", href: `/api/tracks/${r.id}/download`, download: true, run: () => toast.show({ message: downloadedWords(r) }) },
      "-",
      { label: "Details", icon: "info", run: () => openRow(r.id, false) },
    ];
  };

  return (
    <section data-player-keys aria-label="Tracks" className="flex flex-col">
      <div className="flex min-h-11 items-center justify-between gap-2">
        {picking ? (
          <label className="flex min-h-11 items-center gap-2.5 text-[12px] text-mute">
            <input
              type="checkbox"
              className="size-5 accent-(--desk-pri)"
              aria-label="Select all tracks"
              checked={allPicked}
              onChange={() => setPicked(allPicked ? new Set() : new Set(rows.slice(0, BATCH_MAX).map((r) => r.id)))}
            />
            Select all{rows.length > BATCH_MAX ? ` (first ${BATCH_MAX})` : ` (${rows.length})`}
          </label>
        ) : (
          <span className="text-[14px] text-mute tnum">{fmtCount(rows.length)}</span>
        )}
        <button type="button" className={GHOST} onClick={() => (picking ? stopPicking() : setPicking(true))}>
          {picking ? "Done" : "Select"}
        </button>
      </div>
      <ul ref={listRef} className="flex flex-col" aria-label="Review Queue">
        {rows.map((r, i) => {
          const isCurrent = player.current?.id === r.id;
          const playing = isCurrent && player.playing;
          const decision = decisionOf(r);
          const waiting = !decision;
          const open = expanded === r.id;
          const ticked = picked.has(r.id);
          return (
            <li key={r.id} data-row={r.id} aria-current={selected === r.id ? "true" : undefined} onClick={() => (picking ? toggle(r.id) : setSelected(r.id))}>
              <div className={`${LIST_ROW} ${ticked ? "bg-(--desk-sec)" : selected === r.id && !picking ? "bg-card" : ""}`}>
                {/* Select mode: the whole row ticks the track, so a stray tap never plays, keeps or opens it. */}
                {picking && <button type="button" tabIndex={-1} aria-hidden className="absolute inset-0 z-10 cursor-pointer rounded-xl" onClick={(e) => (e.stopPropagation(), toggle(r.id))} />}
                {picking ? (
                  <input
                    type="checkbox"
                    className="relative z-20 m-1 size-5 shrink-0 accent-(--desk-pri)"
                    checked={ticked}
                    onChange={() => toggle(r.id)}
                    onClick={(e) => e.stopPropagation()}
                    aria-label={`Select ${r.artist} - ${r.title}`}
                  />
                ) : (
                  <span aria-hidden className="grid w-7 shrink-0 place-items-center text-[14px] text-mute tnum">
                    {isCurrent ? <DeskBars playing={playing} /> : i + 1}
                  </span>
                )}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelected(r.id);
                    if (isCurrent) player.toggle();
                    else player.play(toPlayer(r), queue);
                  }}
                  // The label replaces what the button holds for screen readers, so it carries the status too (Safety P3, 19 Nov).
                  aria-label={`${playing ? "Pause" : "Play"} ${r.title}${waiting ? ", needs review" : ""}${r.duplicateOf ? ", possible duplicate" : ""}`}
                  className="flex min-h-11 min-w-0 flex-1 flex-col justify-center text-left"
                >
                  <span className={`line-clamp-2 text-[18px] font-semibold leading-[1.3] tracking-[-0.015em] [overflow-wrap:anywhere] ${playing ? "text-lime" : "text-bone"}`}>{r.title}</span>
                  <span className="max-w-full truncate text-[14px] leading-5 text-mute">{[r.artist, ...r.meta].join(" · ")}</span>
                  {r.duplicateOf && <span className="text-[14px] leading-5 text-danger">Possible duplicate</span>}
                </button>
                {/* The length with the status under it. From xl: status, then length, lined up from row to row. */}
                <span className="flex shrink-0 flex-col-reverse items-end text-[13px] leading-5 text-mute xl:flex-row xl:items-center xl:text-[14px]">
                  <span className="xl:w-24 xl:text-right">{decision ? decisionLabel(decision) : "Waiting"}</span>
                  <span className="text-[14px] tnum xl:w-14 xl:text-right">{fmtTime(r.duration)}</span>
                </span>
                <button type="button" aria-haspopup="menu" aria-expanded={menu?.id === r.id} aria-label={`More for ${r.title}`} onClick={(e) => (e.stopPropagation(), setSelected(r.id), setMenu({ id: r.id, anchor: e.currentTarget }))} className={`${ROUND} ${picking ? "invisible" : ""}`}>
                  <MoreDots />
                </button>
              </div>
              {open && !picking && <Expanded row={r} decision={decision} focus={toReply} onClose={() => setExpanded(null)} />}
            </li>
          );
        })}
      </ul>
      {menu && menuRow && (
        <ActionMenu
          label={`More for ${menuRow.title}`}
          head={{ title: menuRow.title, line: [menuRow.artist, menuRow.duration ? fmtTime(menuRow.duration) : null].filter(Boolean).join(" · "), cover: menuRow.cover ?? null }}
          entries={menuFor(menuRow)}
          anchor={menu.anchor}
          onClose={() => setMenu(null)}
        />
      )}
      {picking && picked.size > 0 && (
        <BatchBar
          ids={[...picked]}
          collections={collections}
          onDone={stopPicking}
          onDecide={(d) => setAnswers((all) => answered(all, [...picked], d, null))}
        />
      )}
      <p className="mt-1.5 hidden flex-wrap gap-x-4 gap-y-1 px-2 pb-1 pt-2.5 text-[12px] text-faint lg:flex">
        {[
          ["↑/↓", "select"],
          ["Space", "play"],
          ["K", "keep"],
          ["X", "not for me"],
          ["R", "reply"],
          ["Enter", "details"],
          ["1–4", "jump"],
          ["←/→", "10s"],
          ["U", "undo"],
        ].map(([k, v]) => (
          <span key={k}>
            <span className="font-semibold text-mute">{k}</span> {v}
          </span>
        ))}
      </p>
    </section>
  );
}

const fmtCount = (n: number) => `${n} track${n === 1 ? "" : "s"}`;

function Expanded({ row: r, decision, focus, onClose }: { row: ListRow; decision: Decision | null; focus: number; onClose: () => void }) {
  const toast = useToast();
  const [pending, start] = useTransition();
  const form = useRef<HTMLFormElement>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (focus) area.current?.focus();
  }, [focus]);

  return (
    <div className="mx-2 mb-2 grid gap-5 rounded-[12px] border border-line bg-well p-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="space-y-3 text-sm">
        {r.message ? (
          <figure className="rounded-[11px] border border-line bg-card p-3">
            <figcaption className="label mb-1">{r.canReply === false ? "Message" : `Message from ${r.sender}`}</figcaption>
            <blockquote className="whitespace-pre-wrap text-[15px] text-bone">{r.message}</blockquote>
          </figure>
        ) : (
          <p className="text-mute">No message with this track.</p>
        )}
        {r.canReply === false ? (
          <p className="text-mute">{r.sender}</p>
        ) : (
          <p className="text-mute">
            <Link href={`/dashboard/contacts/${r.senderId}`} className="text-bone underline-offset-4 hover:underline">
              {r.sender}
            </Link>{" "}
            {r.senderEmail && `· ${r.senderEmail} `}
            <span className={`chip ${r.senderVerified ? "border-lime/50 text-lime" : "border-line text-mute"}`}>
              {r.senderVerified ? "Verified" : "Unverified"}
            </span>
          </p>
        )}
        <p className="text-mute">
          {fmtTime(r.duration)}
          {r.mixLabel && ` · ${r.mixLabel}`} · {decisionLabel(decision)} ·{" "}
          {r.played ? "Listened" : "Not listened"} · {r.downloaded ? "Downloaded" : "Not downloaded"}
        </p>
        {/* The one way into the Queue from 1024px, where it is otherwise parked: full=1 keeps the page there. */}
        {/* From 768px the page scrolls inside #main, which keeps its place across the move: start the Queue at its top,
            so "Back to the List" is not left under the top bar. */}
        <Link
          href={`/dashboard/review?view=queue&s=all&t=${r.id}&full=1`}
          onClick={() => document.getElementById("main")?.scrollTo({ top: 0 })}
          className="inline-block underline underline-offset-4 hover:text-lime"
        >
          Open full review →
        </Link>
      </div>
      {r.canReply === false ? (
        // A copy added from Projects (board #406): nothing to reply to, so only Close.
        <div className="flex items-start justify-end">
          <button type="button" className="btn btn-sm text-mute" onClick={onClose}>
            Close
          </button>
        </div>
      ) : (
      <form method="post"
        ref={form}
        // A plain submit, not a form action: React clears a form after its action, and a refused reply keeps its text.
        onSubmit={(e) => {
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          start(async () => {
            // Says what really happened; a refused reply (a limit) stays open with its text.
            const res = await replyToSender(r.senderId, r.id, fd).catch(() => null);
            toast.show({ message: res?.message ?? REPLY_UNSURE, tone: !res || res.status === "refused" ? "error" : "done" });
            if (!res || res.status === "refused") return;
            form.current?.reset();
            onClose();
          });
        }}
      >
        <label htmlFor={`reply-${r.id}`} className="label mb-1.5 block">
          Reply to {r.sender}
        </label>
        <QuickReplies
          senderName={r.sender}
          onPick={(t) => {
            if (area.current) area.current.value = t;
            area.current?.focus();
          }}
        />
        <textarea
          id={`reply-${r.id}`}
          ref={area}
          name="body"
          required
          maxLength={4000}
          className="input mt-2 min-h-24 resize-y rounded-xl! bg-card! max-sm:text-base"
          placeholder="Sent by email"
          onKeyDown={(e) => {
            if (e.key === "Escape") onClose();
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) form.current?.requestSubmit();
          }}
        />
        <div className="mt-2 flex items-center gap-2">
          <button className="btn-lime min-h-11 rounded-[10px]" disabled={pending}>
            {pending ? "Sending…" : "Send reply"}
          </button>
          <ReplyTemplates
            onPick={(t) => {
              if (area.current) area.current.value = t;
              area.current?.focus();
            }}
            current={() => area.current?.value ?? ""}
          />
          <button type="button" className="btn btn-sm text-mute" onClick={onClose}>
            Close
          </button>
        </div>
      </form>
      )}
    </div>
  );
}
