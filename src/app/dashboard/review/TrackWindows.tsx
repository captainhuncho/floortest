"use client";

import { useEffect, useEffectEvent, useRef, useState, useTransition } from "react";
import { Dialog, DIALOG_MAIN } from "@/components/Dialog";
import { FormError } from "@/components/Feedback";
import { useToast } from "@/components/Toast";
import { fmtBytes } from "@/lib/format";
import { askForStems } from "../actions/review";
import { commentOnTrack, deleteComment } from "../actions/team";
import { trackComments, trackStems } from "../actions/track-windows";
import { DESK_LINK, DeskCover, DeskIcon } from "../DeskLook";
import type { QueueRow } from "./queueRow";

const OFFLINE = "That didn't go through, so nothing changed. Check your connection and try again.";

type WindowProps = { row: QueueRow; open: boolean; onClose: () => void };

/** The team's comments on one track, oldest first, and a box for another. */
export function CommentsWindow({ row, open, onClose }: WindowProps) {
  return (
    <Dialog open={open} onClose={onClose} title="Comment for the team" description={row.title}>
      {open && <Comments trackId={row.id} onClose={onClose} />}
    </Dialog>
  );
}

/** A track's stems by name and size with one download, or asking its sender for them. */
export function StemsWindow({ row, open, onClose }: WindowProps) {
  return (
    <Dialog open={open} onClose={onClose} title="Stems" description={row.title}>
      {open && <Stems row={row} onClose={onClose} />}
    </Dialog>
  );
}

/** Reads once as the window opens. An answer of null means there is nothing to show, so the window closes. */
function useWindowRead<T>(read: () => Promise<T | null>, onClose: () => void) {
  const toast = useToast();
  const [data, setData] = useState<T | null>(null);
  const first = useEffectEvent(read);
  const nothing = useEffectEvent(onClose);
  const failed = useEffectEvent(() => {
    onClose();
    toast.show({ message: OFFLINE, tone: "error" });
  });
  useEffect(() => {
    let live = true;
    first().then(
      (d) => live && (d ? setData(d) : nothing()),
      () => live && failed(),
    );
    return () => {
      live = false;
    };
  }, []);
  return [data, setData] as const;
}

function Waiting() {
  return (
    <ul aria-busy className="space-y-2">
      <li className="sr-only">Loading</li>
      {[0, 1].map((i) => (
        <li key={i} aria-hidden className="h-12 rounded-[10px] bg-(--desk-sec) motion-safe:animate-pulse" />
      ))}
    </ul>
  );
}

function Comments({ trackId, onClose }: { trackId: number; onClose: () => void }) {
  const toast = useToast();
  const [list, setList] = useWindowRead(() => trackComments(trackId), onClose);
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const box = useRef<HTMLTextAreaElement>(null);
  if (!list) return <Waiting />;

  // The change is saved by now, so a failed read leaves the list as it was and says nothing about the change.
  const reload = async () => {
    const next = await trackComments(trackId).catch(() => null);
    if (next) setList(next);
  };
  const post = (form: HTMLFormElement) =>
    start(async () => {
      try {
        const refused = await commentOnTrack(trackId, null, new FormData(form));
        setError(refused);
        if (refused) return;
      } catch {
        return void toast.show({ message: OFFLINE, tone: "error" });
      }
      form.reset();
      await reload();
    });
  const remove = (id: number) =>
    start(async () => {
      try {
        await deleteComment(id);
      } catch {
        return void toast.show({ message: OFFLINE, tone: "error" });
      }
      await reload();
      box.current?.focus();
    });

  return (
    <>
      {list.length > 0 && (
        <ul className="mb-4 flex flex-col gap-3">
          {list.map((c) => (
            <li key={c.id} className="flex items-start gap-3">
              <DeskCover src={null} name={c.author} className="size-8 rounded-full text-[11px]" />
              <div className="min-w-0 flex-1">
                <p className="text-[14px] font-semibold [overflow-wrap:anywhere]">{c.author}</p>
                <p className="whitespace-pre-wrap text-[15px] leading-snug [overflow-wrap:anywhere]">{c.body}</p>
              </div>
              {c.canDelete && (
                <button type="button" disabled={busy} onClick={() => remove(c.id)} aria-label={`Delete: ${c.author}, ${c.body.slice(0, 60)}`} className={`shrink-0 ${DESK_LINK}`}>
                  Delete
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      <form
        method="post"
        onSubmit={(e) => {
          e.preventDefault();
          post(e.currentTarget);
        }}
        className="flex flex-col gap-3"
      >
        <textarea ref={box} name="body" required maxLength={1000} aria-label="Comment for the team" className="min-h-24 w-full resize-y rounded-[10px] border border-field bg-card px-3 py-2.5 text-[16px] text-bone" />
        <FormError>{error}</FormError>
        <p className="text-[14px] text-mute">Only you and the team see comments and the shortlist.</p>
        <button disabled={busy} className={`${DIALOG_MAIN} sm:self-end`}>
          Comment
        </button>
      </form>
    </>
  );
}

function Stems({ row, onClose }: { row: QueueRow; onClose: () => void }) {
  const toast = useToast();
  const [list] = useWindowRead(() => trackStems(row.id), onClose);
  const [busy, start] = useTransition();
  if (!list) return <Waiting />;
  const first = row.sender.split(/\s+/)[0];

  if (list.length)
    return (
      <>
        <ul className="divide-y divide-line border-y border-line">
          {list.map((s, i) => (
            <li key={i} className="flex min-h-12 items-center gap-3 py-2">
              <DeskIcon name="wave" className="size-5 text-mute" />
              <span className="min-w-0 flex-1 text-[15px] [overflow-wrap:anywhere]">{s.name}</span>
              <span className="shrink-0 text-[14px] text-mute tnum">{fmtBytes(s.size)}</span>
            </li>
          ))}
        </ul>
        <a href={`/api/tracks/${row.id}/stems/zip`} download className={`mt-4 w-full ${DIALOG_MAIN}`}>
          Download all (ZIP)
        </a>
      </>
    );
  if (row.stemsAsked)
    return (
      <p role="status" className="text-[15px] leading-snug">
        Asked {row.stemsAsked}. Waiting for {first} to upload them. They&apos;ll show up here.
      </p>
    );
  // Once asked, the desk's fresh list says so and the line above takes this one's place.
  const ask = () =>
    start(async () => {
      try {
        await askForStems(row.id);
      } catch {
        toast.show({ message: OFFLINE, tone: "error" });
      }
    });
  return (
    <>
      <p className="mb-4 text-[15px] leading-snug text-mute">Want to play it out properly? Ask {first} for the stems.</p>
      <button type="button" disabled={busy} onClick={ask} className={`w-full ${DIALOG_MAIN}`}>
        Request stems
      </button>
    </>
  );
}
