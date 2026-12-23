"use client";

import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";

/**
 * Short messages after something happened: "Saved", "Link copied", or that it didn't work and what to do. One calm card
 * per message, bottom centre, above the tab bar, mini player and batch bar (globals.css "Toasts"), never over them.
 *
 * - `tone`: "done" (default) for something that worked, "error" for something that didn't. An error stays longer.
 * - `action`: one button, usually Undo. Undoable by default (U runs the latest one); `undoable: false` for one that isn't.
 * - Up to three stack, newest at the bottom; the same message again refreshes the one on screen instead of adding another.
 * - On the phone Queue's card only the newest shows (Design, 23 Dec; globals.css hides the rest from sight). A failure
 *   under it waits with its clock stopped and comes back for the time it had left.
 * - A polite live region: screen readers hear each message once, without interrupting.
 * - Auto-dismiss pauses while the pointer, a finger or keyboard focus is on a message, and picks up where it left off.
 */
/** `run` may answer false: it didn't work and has said so itself. */
type Action = { label: string; run: () => void | Promise<void | boolean>; undoable?: boolean };
type Tone = "done" | "error";
type Toast = { id: number; message: string; tone: Tone; action?: Action; leaving?: boolean };
type ShowArgs = { message: string; tone?: Tone; action?: Action };
type Ctx = { show: (t: ShowArgs) => void; undoLatest: () => boolean };

const ToastContext = createContext<Ctx | null>(null);
type Host = { id: string; el: HTMLElement; rank: number };
const ToastHostContext = createContext<(id: string, el: HTMLElement | null, rank: number) => void>(() => {});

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
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [hosts, setHosts] = useState<Host[]>([]);
  const setHost = useCallback((id: string, el: HTMLElement | null, rank: number) => {
    setHosts((all) => {
      if (all.some((h) => h.id === id && h.el === el)) return all;
      const rest = all.filter((h) => h.id !== id);
      return el ? [...rest, { id, el, rank }] : rest;
    });
  }, []);
  // Highest rank, then the one mounted last.
  const host = hosts.reduce<Host | null>((best, h) => (!best || h.rank >= best.rank ? h : best), null)?.el ?? null;
  // The list lives in a ref too, so show() and the timers work from the current list without side effects in an updater.
  const list = useRef<Toast[]>([]);
  const commit = useCallback((next: Toast[]) => {
    list.current = next;
    setToasts(next);
  }, []);
  const seq = useRef(0);
  const clocks = useRef(new Map<number, Clock>());
  // The latest undoable action outlives its toast, so U still works after it fades.
  const lastAction = useRef<Action | undefined>(undefined);
  const hold = useRef<Hold>({ hover: false, focus: false, touch: false });
  const held = () => hold.current.hover || hold.current.focus || hold.current.touch;

  /** The messages lie on the Queue's card, which has room for one. */
  const single = useRef(false);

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
    /** Stops the clock of each message that has to wait, and lets the others run on from where they stopped. */
    const setClocks = () => {
      const live = list.current.filter((t) => !t.leaving);
      const newest = live.at(-1)?.id;
      for (const t of live) {
        const c = clocks.current.get(t.id);
        if (!c) continue;
        const waits = held() || (single.current && t.tone === "error" && t.id !== newest);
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

  // The messages moved into or out of a modal: the region was mounted again, so a hover, focus or touch that was
  // holding the clocks will never report its end. Let them run.
  useEffect(() => {
    single.current = !!host?.closest("[data-card-messages]");
    resume("hover");
    resume("focus");
    resume("touch");
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the host changes
  }, [host]);

  const show = useCallback(
    ({ message, tone = "done", action }: ShowArgs) => {
      if (action && action.undoable !== false) lastAction.current = action;
      const ttl = action || tone === "error" ? TTL_LONG : TTL;
      const live = list.current.filter((t) => !t.leaving);
      const same = live.find((t) => t.message === message && t.tone === tone);
      const id = same?.id ?? ++seq.current;
      // Where only the newest shows, one said again becomes the newest.
      if (same && single.current) commit([...list.current.filter((t) => t.id !== id), { ...same, action }]);
      else if (same) commit(list.current.map((t) => (t.id === id ? { ...t, action } : t)));
      else {
        // A failure waiting under a newer message isn't pushed out by it.
        const out = live.filter((t) => !single.current || t.tone !== "error");
        for (const t of out.slice(0, Math.max(0, live.length + 1 - MAX))) remove(t.id);
        commit([...list.current, { id, message, tone, action }]);
      }
      const old = clocks.current.get(id);
      if (old?.timer) clearTimeout(old.timer);
      // Under the pointer or focus it stays stopped, with the full time left once it's let go.
      clocks.current.set(id, { timer: null, remaining: ttl, deadline: 0 });
      setClocks();
    },
    [setClocks, remove, commit],
  );

  const undoLatest = useCallback(() => {
    const action = lastAction.current;
    if (!action) return false;
    lastAction.current = undefined;
    // Its message goes, as when its button is pressed.
    const used = list.current.find((t) => t.action === action);
    if (used) remove(used.id);
    void Promise.resolve(action.run()).then((done) => done !== false && show({ message: "Undone" }));
    return true;
  }, [show, remove]);

  useEffect(() => {
    const all = clocks.current;
    return () => {
      for (const c of all.values()) if (c.timer) clearTimeout(c.timer);
    };
  }, []);

  const region = (
    <div
      aria-live="polite"
      aria-label="Messages"
      role="region"
      data-toast-region
      className="pointer-events-none fixed inset-x-0 z-50 flex flex-col items-center gap-2 px-4"
      onMouseEnter={() => pause("hover")}
      onMouseLeave={() => resume("hover")}
      onFocus={() => pause("focus")}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) resume("focus");
      }}
      onTouchStart={() => pause("touch")}
      onTouchEnd={() => resume("touch")}
      onTouchCancel={() => resume("touch")}
    >
      {toasts.map((t) => (
        <ToastCard
          key={t.id}
          toast={t}
          onAction={() => {
            // A second press while the message fades out must not run its action twice.
            if (!list.current.some((x) => x.id === t.id && !x.leaving)) return;
            if (t.action && t.action.undoable !== false) lastAction.current = undefined;
            void t.action?.run();
            remove(t.id);
          }}
          onDismiss={() => remove(t.id)}
        />
      ))}
    </div>
  );

  return (
    <ToastContext.Provider value={{ show, undoLatest }}>
      <ToastHostContext.Provider value={setHost}>{children}</ToastHostContext.Provider>
      {host ? createPortal(region, host) : region}
    </ToastContext.Provider>
  );
}

function ToastCard({ toast, onAction, onDismiss }: { toast: Toast; onAction: () => void; onDismiss: () => void }) {
  const error = toast.tone === "error";
  return (
    <div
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
