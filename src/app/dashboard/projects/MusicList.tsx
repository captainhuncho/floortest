"use client";

import { useId, useState } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/Kit";
import { Dialog, DIALOG_MAIN, DIALOG_QUIET, useConfirm } from "@/components/Dialog";
import { FormError } from "@/components/Feedback";
import { usePlayer } from "@/components/Player";
import { musicToPlayer as toPlayer } from "@/lib/player-track";
import { useToast } from "@/components/Toast";
import { fmtTime } from "@/lib/format";
import { addMusicTo, deleteMusic, moveMusic, renameMusic } from "../actions/music";
import { ActionMenu, type MenuEntry } from "../ActionMenu";
import { MoreDots, ROUND, trackCount } from "../collections/FolderRow";
import { LIST_ROW } from "../collections/folder-look";
import { DeskBars } from "../DeskLook";
import { PlaceList, type Place } from "../PlaceList";
import type { FolderChoice } from "../collections/add-items";
import { NotesSheet } from "../NotesSheet";

export type MusicItem = { id: number; title: string; artist: string; duration: number | null; peaks: number[] | null; added: string; /** What the players show: its project's cover. */ cover?: string | null };

/**
 * The desk's own tracks in one place (a project, or those in none): play any of them; anyone on the desk adds one to
 * the review queue or Prepare (a copy; the track stays here); the owner and admins also rename, move and delete. `here` is the project on screen (null: in no project); `numbered` shows each
 * track's place (a project's page).
 */
export function MusicList({ tracks, canEdit, folders, here, empty, numbered = false, cover }: { tracks: MusicItem[]; canEdit: boolean; folders: FolderChoice[]; here: number | null; empty: string; numbered?: boolean; /** The project's cover, for the menu's top. */ cover?: string | null }) {
  const { current, playing, play, toggle } = usePlayer();
  const [hidden, setHidden] = useState<number[]>([]);
  const [editing, setEditing] = useState<MusicItem | null>(null);
  const [menu, setMenu] = useState<{ t: MusicItem; anchor: HTMLElement } | null>(null);
  const [moving, setMoving] = useState<MusicItem | null>(null);
  const [noting, setNoting] = useState<MusicItem | null>(null);
  const [ask, confirmDialog] = useConfirm();
  const toast = useToast();
  const router = useRouter();
  const shown = tracks.filter((t) => !hidden.includes(t.id));
  const queue = shown.map(toPlayer);

  // Each leaves this list at once and comes back with a message if the server says no.
  async function leave(t: MusicItem, run: () => Promise<{ ok: true } | { ok: false; error: string }>, done: string) {
    setHidden((h) => [...h, t.id]);
    const r = await run().catch(() => ({ ok: false as const, error: "Couldn't do that. Try again." }));
    if (!r.ok) {
      setHidden((h) => h.filter((id) => id !== t.id));
      return toast.show({ message: r.error, tone: "error" });
    }
    toast.show({ message: done });
    router.refresh();
  }

  async function remove(t: MusicItem) {
    const ok = await ask({ title: `Delete ${t.title}?`, body: "The track and its file are deleted from Projects. This can't be undone.", confirmLabel: "Delete", danger: true });
    if (ok) await leave(t, () => deleteMusic(t.id), `Deleted ${t.title}`);
  }

  function moveTo(t: MusicItem, folder: number | null) {
    setMoving(null);
    const name = folder === null ? "no project" : folders.find((f) => f.id === folder)?.name;
    void leave(t, () => moveMusic(t.id, folder), `Moved ${t.title} to ${name}`);
  }

  // The track stays in this list: a copy goes to the queue or Prepare, and a refusal says why.
  async function addTo(t: MusicItem, to: "review" | "prepare") {
    const where = to === "review" ? "your review queue" : "Prepare";
    const r = await addMusicTo(t.id, to).catch(() => ({ ok: false as const, error: "Couldn't do that. Try again." }));
    if (!r.ok) return toast.show({ message: r.error, tone: "error" });
    toast.show({ message: r.already && to === "review" ? `${t.title} is already in your review queue` : `Added ${t.title} to ${where}` });
  }

  if (!shown.length) return <p className="text-[13px] text-mute">{empty}</p>;

  const places: Place[] = [
    ...folders.filter((f) => f.id !== here).map((f) => ({ id: f.id, name: f.name, cover: f.cover, line: `Project · ${trackCount(f.count)}` })),
    ...(here === null ? [] : [{ id: null, name: "No project" }]),
  ];
  // The approved order (10 Dec); a project track has no sender, so its note is filed on the track alone (board #505, spec v3 §5).
  const menuFor = (t: MusicItem): MenuEntry[] => [
    { label: "Add to review queue", icon: "tray", run: () => void addTo(t, "review") },
    { label: "Add to Prepare", icon: "prepare", run: () => void addTo(t, "prepare") },
    { label: "Add a note", icon: "note", run: () => setNoting(t) },
    ...(canEdit
      ? ([
          "-",
          { label: "Rename", icon: "rename", run: () => setEditing(t) },
          ...(places.length ? [{ label: here === null ? "Move to project" : "Move to another project", icon: "folder", run: () => setMoving(t) }] : []),
          "-",
          { label: "Delete", icon: "trash", danger: true, run: () => void remove(t) },
        ] as MenuEntry[])
      : []),
  ];

  return (
    <>
      {/* Rows (owner, 19 Nov: option 63 A): the whole row plays, or pauses and resumes the current track; then length and ···. */}
      <ul className="flex flex-col" aria-label="Tracks">
        {shown.map((t, i) => {
          const on = current?.id === -t.id;
          return (
            <li key={t.id} className={LIST_ROW}>
              {/* No play button: tapping a track plays it; tapping the current track pauses or resumes, like the review queue (owner, 20 Nov). */}
              <button
                type="button"
                onClick={() => (on ? toggle() : play(toPlayer(t), queue))}
                className="flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-lg text-left"
                aria-label={on && playing ? `Pause ${t.title}` : `Play ${t.title}`}
              >
                {numbered ? (
                  <span aria-hidden className="grid w-7 shrink-0 place-items-center text-[14px] text-mute tnum">
                    {on ? <DeskBars playing={playing} /> : i + 1}
                  </span>
                ) : (
                  <span aria-hidden className="grid size-11 shrink-0 place-items-center rounded-lg bg-well text-mute">
                    {on ? <DeskBars playing={playing} /> : <Icon name="music" className="size-4" />}
                  </span>
                )}
                <span className="min-w-0 flex-1">
                  <span className={`line-clamp-2 text-[18px] font-semibold leading-[1.3] tracking-[-0.015em] [overflow-wrap:anywhere] ${on && playing ? "text-lime" : "text-bone"}`}>{t.title}</span>
                  <span className="block truncate text-[14px] leading-5 text-mute">
                    {t.artist || "No artist"}
                    {numbered ? "" : ` · ${t.added}`}
                  </span>
                </span>
              </button>
              <span className="w-11 shrink-0 text-right text-[14px] text-mute tnum">{fmtTime(t.duration)}</span>
              <button type="button" onClick={(e) => setMenu({ t, anchor: e.currentTarget })} aria-haspopup="menu" aria-expanded={menu?.t.id === t.id} aria-label={`More for ${t.title}`} className={ROUND}>
                <MoreDots />
              </button>
            </li>
          );
        })}
      </ul>
      {menu && (
        <ActionMenu
          label={menu.t.title}
          head={{ title: menu.t.title, line: [menu.t.artist || "No artist", fmtTime(menu.t.duration)].join(" · "), cover: cover ?? null }}
          entries={menuFor(menu.t)}
          anchor={menu.anchor}
          onClose={() => setMenu(null)}
        />
      )}
      {editing && <RenameDialog t={editing} onDone={() => setEditing(null)} />}
      {noting && <NotesSheet target={{ kind: "projectTrack", id: noting.id }} name={noting.title} onClose={() => setNoting(null)} />}
      {moving && (
        <Dialog open onClose={() => setMoving(null)} title="Move to project" description={moving.title}>
          <PlaceList places={places} busy={false} onPick={(p) => moveTo(moving, p.id)} />
        </Dialog>
      )}
      {confirmDialog}
    </>
  );
}

function RenameDialog({ t, onDone }: { t: MusicItem; onDone: () => void }) {
  const form = useId();
  const router = useRouter();
  const [title, setTitle] = useState(t.title);
  const [artist, setArtist] = useState(t.artist);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) return setError("The track needs a title.");
    setBusy(true);
    const r = await renameMusic(t.id, title, artist).catch(() => ({ ok: false as const, error: "Couldn't save. Try again." }));
    setBusy(false);
    if (!r.ok) return setError(r.error);
    router.refresh();
    onDone();
  }

  const field = "input min-h-12 text-[16px]!";
  return (
    <Dialog
      open
      onClose={onDone}
      busy={busy}
      title="Rename"
      actions={
        <>
          <button type="button" onClick={onDone} disabled={busy} className={DIALOG_QUIET}>
            Cancel
          </button>
          <button form={form} disabled={busy} className={DIALOG_MAIN}>
            {busy ? "Saving…" : "Save"}
          </button>
        </>
      }
    >
      <form id={form} method="post" onSubmit={save} className="flex flex-col gap-3">
        <label className="flex flex-col gap-1.5">
          <span className="text-[13px] text-mute">Title</span>
          <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} data-autofocus className={field} />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="text-[13px] text-mute">Artist</span>
          <input value={artist} onChange={(e) => setArtist(e.target.value)} maxLength={200} className={field} />
        </label>
        <FormError>{error}</FormError>
      </form>
    </Dialog>
  );
}
