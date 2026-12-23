"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { FormError } from "@/components/Feedback";
import { useFocusTrap } from "@/components/useFocusTrap";
import { fmtDate } from "@/lib/format";
import { addTeamNote, deleteTeamNote, teamNotesFor } from "./actions/notes";

/** One note as the page reads it (src/lib/team-notes.ts notesOn): plain text, the author's name or "Former teammate". */
export type NoteView = { id: number; author: string; body: string; createdAt: number; canDelete: boolean };
export type NotesTarget = { kind: "callout" | "project" | "projectTrack"; id: number };

/** Longest note per target, as the server keeps it (NOTE_MAX). */
const MAX = { callout: 1000, project: 1000, projectTrack: 4000 } as const;

/** "Notes" or "Notes 3", for the ··· menu row (spec v3 §5: the count when there are any). */
export const notesLabel = (count: number) => (count ? `Notes ${count}` : "Notes");

/** A page's Notes row in ···: what it opens and how many notes there are. */
export type NotesData = { target: NotesTarget; count: number };

/**
 * The Notes sheet on a callout's or a project's page, or a project track (board #505, spec v3 §5): the name under the
 * title, notes newest first (author, time, text), a box and Add at the bottom. Notes are for the desk only and are never
 * sent to anyone. On a desk with no team they work as the person's own notes. Escape, ✕ or a tap outside closes it.
 * It reads the list when it opens and after each change; the page refreshes behind it so the ··· count stays right.
 */
export function NotesSheet({ target, name, onClose }: { target: NotesTarget; name: string; onClose: () => void }) {
  const router = useRouter();
  const box = useRef<HTMLDivElement>(null);
  const [list, setList] = useState<{ notes: NoteView[]; solo: boolean } | null>(null);
  const [failed, setFailed] = useState(false);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  useFocusTrap(box);
  const load = useCallback(async () => {
    try {
      const r = await teamNotesFor(target.kind, target.id);
      if (!r) throw new Error("not found");
      setFailed(false);
      setList(r);
    } catch {
      setFailed(true);
    }
  }, [target.kind, target.id]);
  useEffect(() => {
    // The first read: state is set in the callbacks, never while the effect runs.
    let live = true;
    teamNotesFor(target.kind, target.id).then(
      (r) => live && (r ? setList(r) : setFailed(true)),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [target.kind, target.id]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  // Alone on the desk there is no team to write for (owner, 23 Dec).
  const write = list?.solo ? "Write a note" : "Write a note for the team";

  const add = (e: React.FormEvent) => {
    e.preventDefault();
    start(async () => {
      const err = await addTeamNote(target.kind, target.id, text);
      setError(err);
      if (err) return;
      setText("");
      await load();
      router.refresh();
    });
  };
  const remove = (id: number) =>
    start(async () => {
      await deleteTeamNote(id);
      await load();
      router.refresh();
    });

  const field = `note-${target.kind}-${target.id}`;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center overscroll-contain bg-black/60 p-4 pb-[max(2rem,env(safe-area-inset-bottom))] backdrop-blur-[2px] sm:items-center" onClick={onClose}>
      <div
        ref={box}
        tabIndex={-1}
        role="dialog"
        aria-modal
        aria-labelledby={`${field}-h`}
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[min(80dvh,640px)] w-full max-w-md flex-col overflow-hidden rounded-[18px] border border-line bg-card text-[13px] text-bone shadow-pop"
      >
        <div className="flex items-start justify-between gap-3 border-b border-line px-4 py-3">
          <div className="min-w-0">
            <h2 id={`${field}-h`} className="text-[15px] font-semibold">
              Notes
            </h2>
            <p className="truncate text-[12px] text-mute">{name}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="-mr-2 grid size-11 shrink-0 place-items-center rounded-full text-mute hover:bg-well hover:text-bone">
            ✕
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3">
          {failed ? (
            <div className="flex flex-col items-center gap-2 py-6 text-[12.5px] text-mute">
              <p>Can&apos;t load notes.</p>
              <button type="button" className="btn-ghost btn-sm min-h-11" onClick={() => (setFailed(false), setList(null), void load())}>
                Try again
              </button>
            </div>
          ) : !list ? (
            <ul aria-hidden className="space-y-2">
              {[0, 1, 2].map((i) => (
                <li key={i} className="h-14 rounded-[11px] border border-line bg-well motion-safe:animate-pulse" />
              ))}
            </ul>
          ) : list.notes.length ? (
            <ul className="space-y-2">
              {list.notes.map((n) => (
                <li key={n.id} className="rounded-[11px] border border-line bg-well px-3 py-2 text-[12.5px]">
                  <p className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="font-semibold text-bone">{n.author}</span>
                    <span className="text-[11px] text-faint">
                      {fmtDate(n.createdAt)}
                      {n.canDelete && (
                        <button type="button" disabled={pending} className="ml-2 underline-offset-2 hover:text-danger hover:underline tap-text" onClick={() => remove(n.id)}>
                          Delete
                        </button>
                      )}
                    </span>
                  </p>
                  {/* Plain text: React escapes it, and line breaks are kept. */}
                  <p className="mt-1 whitespace-pre-wrap text-mute [overflow-wrap:anywhere]">{n.body}</p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="py-6 text-center text-[12.5px] text-mute">{list.solo ? "No notes yet." : "No notes yet. Notes here are for your team only."}</p>
          )}
        </div>

        <form method="post" onSubmit={add} className="border-t border-line px-4 py-3">
          <div className="flex flex-col gap-2 sm:flex-row">
            <label className="sr-only" htmlFor={field}>
              {write}
            </label>
            <textarea
              id={field}
              value={text}
              onChange={(e) => setText(e.target.value)}
              required
              rows={2}
              maxLength={MAX[target.kind]}
              placeholder={write}
              className="input min-h-11 min-w-0 flex-1 rounded-xl! bg-well! max-sm:text-base sm:text-[12.5px]"
            />
            <button disabled={pending || !text.trim()} className="btn-ghost btn-sm min-h-11 shrink-0">
              {pending ? "Adding…" : "Add"}
            </button>
          </div>
          <FormError className="mt-2">{error}</FormError>
          <p className="mt-2 text-[11px] text-faint">{list?.solo ? "Only you see notes." : "Only you and the team see notes."}</p>
        </form>
      </div>
    </div>
  );
}
