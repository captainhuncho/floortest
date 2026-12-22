"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CARD, Icon, IconBox } from "@/components/Kit";
import { useConfirm } from "@/components/Dialog";
import { FormError } from "@/components/Feedback";
import { useToast } from "@/components/Toast";
import { createProject, deleteProject, renameProject } from "../actions/music";
import { GHOST_TALL, LIME } from "../kitButtons";
import { ActionMenu, type MenuEntry } from "../ActionMenu";
import { MoveToFolder, NameSheet } from "../collections/Folders";
import { canMoveFolder, type FolderChoice } from "../collections/add-items";
import { FolderRow, MoreDots, ROUND, trackCount } from "../collections/FolderRow";
import { fmtLength } from "../collections/FolderPage";
import { useCoverChoice } from "../collections/CoverChoice";
import { NotesSheet, notesLabel, type NotesData } from "../NotesSheet";

export type ProjectView = { id: number; name: string; count: number; duration: number; /** Its own cover, when the owner chose one. */ art?: string | null };

/** A new project's name, in a small form. */
function NameForm({ initial = "", label, onSave, onCancel }: { initial?: string; label: string; onSave: (name: string) => Promise<string | null>; onCancel: () => void }) {
  const [name, setName] = useState(initial);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  return (
    <form method="post"
      className={`flex w-full flex-wrap items-end gap-3 ${CARD} p-3`}
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => setError((await onSave(name)) ?? ""));
      }}
    >
      <label className="block min-w-0 flex-1 basis-60 space-y-1.5">
        <span className="text-[11.5px] text-mute">Project name</span>
        <input value={name} onChange={(e) => setName(e.target.value)} className="input max-sm:text-base" placeholder="e.g. Summer EP" autoFocus required maxLength={60} />
      </label>
      <button className={LIME} disabled={pending}>
        {pending ? "Saving…" : label}
      </button>
      <button type="button" className={GHOST_TALL} onClick={onCancel} disabled={pending}>
        Cancel
      </button>
      <FormError className="basis-full">{error}</FormError>
    </form>
  );
}

/** New project: a button on phones, a dashed tile in the grid from md (as New collection). */
export function NewProject() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  if (open)
    return (
      <div className="order-first col-span-full md:order-none">
        <NameForm
          label="Create"
          onCancel={() => setOpen(false)}
          onSave={async (name) => {
            const r = await createProject(name);
            if (!r.ok) return r.error;
            setOpen(false);
            router.push(`/dashboard/projects/${r.id}`);
            return null;
          }}
        />
      </div>
    );
  return (
    <>
      <button onClick={() => setOpen(true)} className={`${LIME} order-first w-full gap-1.5 md:hidden`}>
        <Icon name="plus" className="size-4" />
        New project
      </button>
      <button
        onClick={() => setOpen(true)}
        className="hidden min-h-[132px] flex-col items-center justify-center gap-1.5 rounded-[18px] border border-dashed border-line-2 p-3 text-center transition-colors hover:bg-well md:flex"
      >
        <IconBox name="plus" small />
        <span className="text-[13px] font-semibold text-bone">New project</span>
        <span className="text-[11.5px] text-mute">A folder for your own tracks</span>
      </button>
    </>
  );
}

/** The ··· button and what it opens: `showOpen` and `onMove` in the list (the page is already the project). A Member sees Notes only. */
function ProjectMenu({ p, showOpen, onMove, canEdit = true, notes }: { p: ProjectView; showOpen: boolean; onMove?: () => void; canEdit?: boolean; notes?: NotesData }) {
  const router = useRouter();
  const toast = useToast();
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const [noting, setNoting] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [ask, confirmDialog] = useConfirm();
  const cover = useCoverChoice("project", p.id, p.name);
  const remove = async () => {
    const ok = await ask({ title: `Delete ${p.name}?`, body: "The project goes; its tracks stay in Projects, outside any project.", confirmLabel: "Delete project", danger: true });
    if (!ok) return;
    const r = await deleteProject(p.id);
    if (!r.ok) return toast.show({ message: r.error, tone: "error" });
    toast.show({ message: `Deleted ${p.name}` });
    router.push("/dashboard/collections?tab=projects");
  };
  const entries: (MenuEntry | false | undefined)[] = [
    showOpen && { label: "Open project", icon: "collections", href: `/dashboard/projects/${p.id}` },
    notes && { label: notesLabel(notes.count), icon: "note", run: () => setNoting(true) },
    "-",
    canEdit && { label: "Rename project", icon: "rename", run: () => setRenaming(true) },
    canEdit && { label: "Change cover", icon: "image", run: cover.choose },
    canEdit && !!p.art && { label: "Remove cover", icon: "x", run: cover.remove },
    canEdit && onMove && { label: "Move to folder", icon: "folder", run: onMove },
    "-",
    canEdit && { label: "Delete project", icon: "trash", danger: true, run: () => void remove() },
  ];
  return (
    <>
      <button onClick={(e) => setMenu(e.currentTarget)} aria-haspopup="menu" aria-expanded={!!menu} aria-label={`More for ${p.name}`} className={ROUND} disabled={cover.busy}>
        <MoreDots />
      </button>
      {cover.picker}
      {menu && <ActionMenu label={p.name} head={{ title: p.name, line: `Project · ${trackCount(p.count)}`, cover: p.art ?? null }} entries={entries.filter((e) => !!e)} anchor={menu} onClose={() => setMenu(null)} />}
      {noting && notes && <NotesSheet target={notes.target} name={p.name} onClose={() => setNoting(false)} />}
      {renaming && (
        <NameSheet
          title="Rename project"
          label="Save"
          initial={p.name}
          onClose={() => setRenaming(false)}
          onSave={async (name) => {
            const r = await renameProject(p.id, name);
            if (!r.ok) return r.error;
            router.refresh();
            return null;
          }}
        />
      )}
      {confirmDialog}
    </>
  );
}

/** One project as a folder in the list: its own cover, else the plain music tile (project tracks carry no artwork yet), its name and its tracks. The whole row opens it. */
export function ProjectTile({ p, canEdit, folders, folderId = null }: { p: ProjectView; canEdit: boolean; /** The desk's project folders, for Move to folder. */ folders?: FolderChoice[]; folderId?: number | null }) {
  const [moving, setMoving] = useState(false);
  return (
    <FolderRow
      href={`/dashboard/projects/${p.id}`}
      name={p.name}
      spoken={`Open ${p.name}, project, ${trackCount(p.count)}`}
      covers={p.art ? [p.art] : []}
      empty={p.count === 0 && !p.art}
      line={p.count ? `${trackCount(p.count)}${p.duration ? ` · ${fmtLength(p.duration)}` : ""}` : "No tracks yet"}
      menu={canEdit && <ProjectMenu p={p} showOpen onMove={canMoveFolder(folders, folderId) ? () => setMoving(true) : undefined} />}
    >
      {moving && folders && <MoveToFolder kind="project" itemId={p.id} itemName={p.name} current={folderId} folders={folders} onClose={() => setMoving(false)} />}
    </FolderRow>
  );
}

/** The tools on a project's page: ··· with rename and delete. */
export function ProjectTools({ p, canEdit = true, notes }: { p: ProjectView; canEdit?: boolean; notes?: NotesData }) {
  return <ProjectMenu p={p} showOpen={false} canEdit={canEdit} notes={notes} />;
}
