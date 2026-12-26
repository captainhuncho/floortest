"use client";

import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useHeightVar } from "./useHeightVar";

/**
 * Short messages after something happened: "Saved", "Link copied", or that it didn't work and what to do. One calm card
 * per message, bottom centre, above the tab bar, mini player and batch bar (globals.css "Toasts"), never over them.
 *
 * - `tone`: "done" (default) for something that worked, "error" for something that didn't. An error stays longer.
 * - `action`: one button, usually Undo. Undoable by default (U runs the latest one); `undoable: false` for one that isn't.
 * - Up to three stack, newest at the bottom; the same message again refreshes the one on screen instead of adding another.
 * - `line`: Kept, Not for me and Undone. Where the page has a line for them (the phone Queue, `useToastLine`) they are
 *   drawn in it, only the newest, and at the bottom while the line is out of view; every other message is at the bottom.
 * - A polite live region: screen readers hear each message once, without interrupting.
 * - Auto-dismiss pauses while the pointer, a finger or keyboard focus is on a message, and picks up where it left off.
 */
/** `run` may answer false: it didn't work and has said so itself. */
type Action = { label: string; run: () => void | Promise<void | boolean>; undoable?: boolean };
type Tone = "done" | "error";
type Line = { as: "kept" | "passed"; title: string } | { as: "undone" };
/** `quiet`: read out by the page's own region, not where it is drawn, so moving it never reads it again. */
type Toast = { id: number; message: string; tone: Tone; action?: Action; line?: Line; quiet?: boolean; track?: number; leaving?: boolean };
/** `track`: the message is about an answer (Keep, Not for me, back to Needs review) on this track, saved or refused. */
type ShowArgs = { message: string; tone?: Tone; action?: Action; line?: Line; track?: number };
type Ctx = {
  show: (t: ShowArgs) => void;
  /** An action whose message waits for a save: U already runs it. Give `show` the same action, or call what this returns if there will be no message. */
  soon: (action: Action) => () => void;
  /** A newer answer on this track is saved: earlier messages about its answers go, with their Undo. `show` does it for one with a message. */
  answered: (track: number) => void;
  undoLatest: () => boolean;
  /** The page's own host has no room for the messages in it: they go to the bottom, and stay there until all have gone. */
  toBottom: () => void;
};

const ToastContext = createContext<Ctx | null>(null);
type Host = { id: string; el: HTMLElement; rank: number };
const ToastHostContext = createContext<(id: string, el: HTMLElement | null, rank: number) => void>(() => {});
/** The page's line for Kept, Not for me and Undone: where it is, whether it is in view, and where the keyboard goes next. */
type LinePlace = { el: HTMLElement; inView: boolean; focus: () => HTMLElement | null };
const ToastLineContext = createContext<(place: LinePlace | null) => void>(() => {});

/** A host inside a modal: it wins over a host in the page behind it, which the modal covers and makes inert. */
const MODAL_HOST = 1;
/** A host in the page itself (the Queue draws its messages above Keep and Not for me). */
export const PAGE_HOST = 0;

/**
 * For a modal that stays open while its own actions show messages (the full player): put `<div ref={useToastHost()} />`
 * inside its `<dialog>`. A modal makes the page behind it inert and covers it, so messages drawn in the page could be
 * neither seen nor pressed; while the host is mounted they are drawn inside the modal, placed by globals.css.
 *
 * A page can host its messages too (`useToastHost(PAGE_HOST)`, the Review Queue): they are drawn where its element
 * sits. With several hosts mounted the highest rank wins, then the one mounted last; when a host goes, the messages
 * fall back to the next one, or to the bottom of the screen.
 */
export function useToastHost(rank: number = MODAL_HOST) {
  const set = useContext(ToastHostContext);
  const id = useId();
  return useCallback((el: HTMLElement | null) => set(id, el, rank), [set, id, rank]);
}
/** Gives the page a line for Kept, Not for me and Undone. Null while the page has none at this size. */
export const useToastLine = () => useContext(ToastLineContext);
export const useToast = () => {
  const c = useContext(ToastContext);
  if (!c) throw new Error("useToast outside ToastProvider");
  return c;
};

const TTL = 6000;
/** With an action (Undo) or after a failure: longer, there's something to read and decide. */
const TTL_LONG = 10_000;
/** Matches the exit fade in globals.css ([data-toast][data-leaving]). */
const EXIT_MS = 150;
const MAX = 3;

type Hold = { hover: boolean; focus: boolean; touch: boolean };
type Clock = { timer: ReturnType<typeof setTimeout> | null; remaining: number; deadline: number };

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const tall = useHeightVar("--toasts-h");
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [hosts, setHosts] = useState<Host[]>([]);
  const setHost = useCallback((id: string, el: HTMLElement | null, rank: number) => {
    setHosts((all) => {
      if (all.some((h) => h.id === id && h.el === el)) return all;
      const rest = all.filter((h) => h.id !== id);
      return el ? [...rest, { id, el, rank }] : rest;
    });
  }, []);
  // Once at the bottom they stay there: going back to a place they don't fit in would only move them out again.
  const [atBottom, setAtBottom] = useState(false);
  // Highest rank, then the one mounted last.
  const host = hosts.filter((h) => !atBottom || h.rank !== PAGE_HOST).reduce<Host | null>((best, h) => (!best || h.rank >= best.rank ? h : best), null)?.el ?? null;
  const [place, setPlace] = useState<LinePlace | null>(null);
  // A modal's host comes first: it covers the page and its line.
  const line = host ? null : place;
  const lineNow = useRef<LinePlace | null>(null);
  useLayoutEffect(() => void (lineNow.current = line), [line]);
  // The list lives in a ref too, so show() and the timers work from the current list without side effects in an updater.
  const list = useRef<Toast[]>([]);
  const commit = useCallback((next: Toast[]) => {
    list.current = next;
    setToasts(next);
    if (!next.length) setAtBottom(false);
  }, []);
  const toBottom = useCallback(() => setAtBottom(list.current.length > 0), []);
  const seq = useRef(0);
  const clocks = useRef(new Map<number, Clock>());
  // The latest undoable action outlives its toast, so U still works after it fades.
  const lastAction = useRef<Action | undefined>(undefined);
  /** Undoable actions whose message isn't up yet, oldest first (`soon`). They are newer than any that has one. */
  const coming = useRef<readonly Action[]>([]);
  const soon = useCallback((action: Action) => {
    coming.current = [...coming.current, action];
    return () => void (coming.current = coming.current.filter((a) => a !== action));
  }, []);
  const hold = useRef<Hold>({ hover: false, focus: false, touch: false });
  const held = () => hold.current.hover || hold.current.focus || hold.current.touch;

  const { remove, setClocks } = useMemo(() => {
    const remove = (id: number) => {
      const c = clocks.current.get(id);
      if (c?.timer) clearTimeout(c.timer);
      clocks.current.delete(id);
      if (!list.current.some((t) => t.id === id && !t.leaving)) return;
      commit(list.current.map((t) => (t.id === id ? { ...t, leaving: true } : t)));
      setTimeout(() => commit(list.current.filter((t) => t.id !== id)), EXIT_MS);
      setClocks();
    };
    /** Stops every clock while a message is held, and lets them run on from where they stopped. */
    const setClocks = () => {
      const waits = held();
      for (const t of list.current.filter((t) => !t.leaving)) {
        const c = clocks.current.get(t.id);
        if (!c) continue;
        if (waits && c.timer) {
          clearTimeout(c.timer);
          clocks.current.set(t.id, { timer: null, remaining: Math.max(0, c.deadline - Date.now()), deadline: 0 });
        } else if (!waits && !c.timer) {
          const ms = Math.max(1500, c.remaining);
          clocks.current.set(t.id, { timer: setTimeout(() => remove(t.id), ms), remaining: ms, deadline: Date.now() + ms });
        }
      }
    };
    return { remove, setClocks };
  }, [commit]);

  const pause = (why: keyof Hold) => {
    hold.current[why] = true;
    setClocks();
  };
  const resume = (why: keyof Hold) => {
    hold.current[why] = false;
    setClocks();
  };

  const letGo = useCallback(() => {
    hold.current = { hover: false, focus: false, touch: false };
    setClocks();
  }, [setClocks]);
  // The messages moved into or out of a modal or the line: a hover, focus or touch that was holding the clocks will
  // never report its end. Let them run.
  const inLine = line?.inView ? line.el : null;
  useEffect(letGo, [host, inLine, letGo]);

  const answered = useCallback(
    (track: number) => {
      for (const t of list.current) {
        if (t.track !== track || t.leaving) continue;
        if (t.action && lastAction.current === t.action) lastAction.current = undefined;
        remove(t.id);
      }
    },
    [remove],
  );

  const show = useCallback(
    ({ message, tone = "done", action, line, track }: ShowArgs) => {
      // By the track, not its name: two can share one. A refusal leaves the earlier messages: that answer still stands.
      if (track !== undefined && tone === "done") answered(track);
      coming.current = coming.current.filter((a) => a !== action);
      if (action && action.undoable !== false) lastAction.current = action;
      const ttl = action || tone === "error" ? TTL_LONG : TTL;
      const quiet = !!line && !!lineNow.current;
      // The line has room for one: the newest takes the place of the one before, which doesn't come back.
      if (quiet) for (const t of list.current) if (t.line && !t.leaving && t.message !== message) remove(t.id);
      const live = list.current.filter((t) => !t.leaving);
      const same = live.find((t) => t.message === message && t.tone === tone && t.track === track);
      const id = same?.id ?? ++seq.current;
      if (same) commit(list.current.map((t) => (t.id === id ? { ...t, action } : t)));
      else {
        // One in the line takes no room at the bottom.
        const stack = lineNow.current?.inView ? live.filter((t) => !t.line) : live;
        const more = quiet && lineNow.current?.inView ? 0 : 1;
        for (const t of stack.slice(0, Math.max(0, stack.length + more - MAX))) remove(t.id);
        commit([...list.current, { id, message, tone, action, line, quiet, track }]);
      }
      const old = clocks.current.get(id);
      if (old?.timer) clearTimeout(old.timer);
      // Under the pointer or focus it stays stopped, with the full time left once it's let go.
      clocks.current.set(id, { timer: null, remaining: ttl, deadline: 0 });
      setClocks();
    },
    [setClocks, remove, commit, answered],
  );

  /** Not over an answer given since, which would take its Undo away. */
  const undone = useCallback(() => {
    if (lineNow.current && list.current.some((t) => t.line && t.action && !t.leaving)) return;
    show({ message: "Undone", line: { as: "undone" } });
  }, [show]);

  const undoLatest = useCallback(() => {
    const action = coming.current.at(-1) ?? lastAction.current;
    if (!action) return false;
    coming.current = coming.current.filter((a) => a !== action);
    lastAction.current = undefined;
    // Its message goes, as when its button is pressed.
    const used = list.current.find((t) => t.action === action);
    if (used) remove(used.id);
    void Promise.resolve(action.run()).then((done) => done !== false && undone());
    return true;
  }, [undone, remove]);

  useEffect(() => {
    const all = clocks.current;
    return () => {
      for (const c of all.values()) if (c.timer) clearTimeout(c.timer);
    };
  }, []);

  const holding = {
    onMouseEnter: () => pause("hover"),
    onMouseLeave: () => resume("hover"),
    onFocus: () => pause("focus"),
    onBlur: (e: React.FocusEvent) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) resume("focus");
    },
    onTouchStart: () => pause("touch"),
    onTouchEnd: () => resume("touch"),
    onTouchCancel: () => resume("touch"),
  };
  const act = (t: Toast) => {
    // A second press while the message fades out must not run its action twice.
    if (!list.current.some((x) => x.id === t.id && !x.leaving)) return;
    // An older message's own Undo leaves U to the newest one.
    if (lastAction.current === t.action) lastAction.current = undefined;
    const run = Promise.resolve(t.action?.run());
    // The line says so for its button too, not only for the U key.
    if (t.line && line) void run.then((done) => done !== false && undone());
    remove(t.id);
  };
  const region = (
    <div ref={tall} aria-live="polite" aria-label="Messages" role="region" data-toast-region className="pointer-events-none fixed inset-x-0 z-50 flex flex-col items-center gap-2 px-4" {...holding}>
      {toasts
        .filter((t) => !(inLine && t.line))
        .map((t) => (
          <ToastCard key={t.id} toast={t} next={t.line && line ? line.focus : undefined} onGone={letGo} onAction={() => act(t)} onDismiss={() => remove(t.id)} />
        ))}
    </div>
  );
  const answers = toasts.filter((t) => t.line);
  const newest = answers.filter((t) => !t.leaving).at(-1) ?? answers.at(-1);

  return (
    <ToastContext.Provider value={{ show, soon, answered, undoLatest, toBottom }}>
      <ToastLineContext.Provider value={setPlace}>
        <ToastHostContext.Provider value={setHost}>{children}</ToastHostContext.Provider>
      </ToastLineContext.Provider>
      {host ? createPortal(region, host) : region}
      <div aria-live="polite" className="sr-only">
        {newest?.quiet && <p key={newest.id}>{newest.message}</p>}
      </div>
      {inLine && newest?.line && line && createPortal(<ToastLine key={newest.id} toast={newest} line={newest.line} next={line.focus} onGone={letGo} onAction={() => act(newest)} holding={holding} />, inLine)}
    </ToastContext.Provider>
  );
}

type Going = { toast: Toast; next?: () => HTMLElement | null; onGone: () => void; onAction: () => void };

/** With `next`: a message that goes while the keyboard is on it passes the focus on, so it is never lost to the top. */
function useFocusOn({ toast, next, onGone }: Omit<Going, "onAction">) {
  const box = useRef<HTMLDivElement>(null);
  const pass = useRef(() => {});
  useLayoutEffect(() => {
    pass.current = () => {
      if (!next || !box.current?.contains(document.activeElement)) return;
      next()?.focus({ preventScroll: true });
      onGone();
    };
  }, [next, onGone]);
  useEffect(() => {
    if (toast.leaving) pass.current();
  }, [toast.leaving]);
  useLayoutEffect(() => () => pass.current(), []);
  return box;
}

const LINE_WORDS = { kept: "kept", passed: "not for me", undone: "Undone" };

/**
 * One message in the page's line: no box and no close button. Short of room, the name is cut first, then goes (it wraps
 * under the clipped line), then "not for me" is cut; the mark and Undo always show in full (Design, 23 Dec).
 */
function ToastLine({ toast, line, next, onGone, onAction, holding }: Going & { line: Line; holding: React.HTMLAttributes<HTMLDivElement> }) {
  const box = useFocusOn({ toast, next, onGone });
  // A pointer or finger on it won't report leaving once it is gone.
  useLayoutEffect(() => onGone, [onGone]);
  const title = line.as === "undone" ? "" : line.title;
  return (
    <div ref={box} data-toast data-leaving={toast.leaving ? "" : undefined} className="pointer-events-auto flex min-h-11 w-fit max-w-full items-center text-[14px] leading-[1.5] text-bone" {...holding}>
      <svg viewBox="0 0 24 24" aria-hidden className={`mr-1.5 size-[18px] shrink-0 ${line.as === "kept" ? "text-lime" : ""}`} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        {line.as === "passed" ? <path d="M6 6l12 12M18 6 6 18" /> : <path d="M5 12.5l4.5 4.5L19 7.5" />}
      </svg>
      {title && (
        <span className="max-h-[1.5em] min-w-0 shrink-[99999] overflow-hidden font-semibold">
          <span className="inline-block w-0 align-top" />
          <wbr />
          <span className={`mr-[0.3em] inline-block truncate align-top ${title.length > 3 ? "min-w-[2.5em] max-w-[calc(100%-0.3em)]" : ""}`}>{title}</span>
        </span>
      )}
      <span className={line.as === "passed" ? "min-w-0 truncate" : "shrink-0"}>{LINE_WORDS[line.as]}</span>
      {toast.action && (
        <button type="button" onClick={onAction} className="ml-2 min-h-11 min-w-11 shrink-0 px-1 font-semibold underline underline-offset-4">
          {toast.action.label}
        </button>
      )}
    </div>
  );
}

function ToastCard({ toast, next, onGone, onAction, onDismiss }: Going & { onDismiss: () => void }) {
  const box = useFocusOn({ toast, next, onGone });
  const error = toast.tone === "error";
  return (
    <div
      ref={box}
      aria-live={toast.quiet ? "off" : undefined}
      data-toast
      data-tone={toast.tone}
      data-leaving={toast.leaving ? "" : undefined}
      className="pointer-events-auto flex w-full max-w-[26rem] items-center gap-2.5 rounded-card border border-line-2 bg-ink-2 py-1 pl-3.5 pr-1 text-[13px] leading-5 text-bone shadow-pop"
    >
      <span aria-hidden className={`grid size-5 shrink-0 place-items-center rounded-full ${error ? "bg-danger/15 text-danger" : "bg-ink-4 text-bone"}`}>
        <svg viewBox="0 0 24 24" className="size-3" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
          {error ? <path d="M12 7v6M12 17h.01" /> : <path d="M6.5 12.5l3.5 3.5 7.5-8" />}
        </svg>
      </span>
      <p className="min-w-0 flex-1 py-2.5 [overflow-wrap:anywhere]">
        {error && <span className="sr-only">Didn&apos;t work: </span>}
        {toast.message}
      </p>
      {toast.action && (
        <button type="button" className="min-h-11 shrink-0 rounded-control px-2.5 text-[13px] font-semibold text-bone underline underline-offset-4 hover:bg-ink-4" onClick={onAction}>
          {toast.action.label}
          {toast.action.undoable !== false && <span className="font-normal text-faint max-md:hidden"> (U)</span>}
        </button>
      )}
      <button type="button" onClick={onDismiss} aria-label="Dismiss" className="grid size-11 shrink-0 place-items-center rounded-control text-faint hover:bg-ink-4 hover:text-bone">
        <svg viewBox="0 0 24 24" aria-hidden className="size-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
          <path d="M7 7l10 10M17 7 7 17" />
        </svg>
      </button>
    </div>
  );
}
