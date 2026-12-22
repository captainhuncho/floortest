/**
 * The rules behind Collections' two tabs and their + Add menus (owner, 20 Nov: option 66). Plain functions, so the
 * pages and the tests share them.
 */
export type CollectionsTab = "callouts" | "projects";
export type AddKind = "callout" | "project" | "folder" | "import";
export type AddItem = { kind: AddKind; name: string; line: string; icon: "plus" | "folder" | "upload" | "collections" };

/** The tab a Collections address asks for: Projects only when it says so; anything else, old `?kind=callouts` links included, is Callouts. */
export function tabFrom(params: { tab?: string }): CollectionsTab {
  return params.tab === "projects" ? "projects" : "callouts";
}

/**
 * What each tab's + Add offers. Callouts: Callout, Folder. Projects: Import, Project, Folder. No Record. Inside a folder
 * there's no Folder (no folders in folders); what you make lands in that folder, so a callout there needs both making
 * (canCreate) and filing (canEdit). A ticked Member may make callouts (canCreate) but not projects or folders (canEdit:
 * owner and A&R / Admin).
 */
export function addItems({ tab, inFolder, canEdit, canCreate }: { tab: CollectionsTab; inFolder: boolean; canEdit: boolean; canCreate: boolean }): AddItem[] {
  const folder: AddItem = { kind: "folder", name: "Folder", line: tab === "callouts" ? "Groups callouts" : "Groups projects", icon: "folder" };
  if (tab === "callouts") {
    const callout: AddItem = { kind: "callout", name: "Callout", line: "A playlist people send tracks into", icon: "plus" };
    return [...(canCreate && (canEdit || !inFolder) ? [callout] : []), ...(canEdit && !inFolder ? [folder] : [])];
  }
  if (!canEdit) return [];
  return [
    { kind: "import", name: "Import", line: "Bring in tracks from your files", icon: "upload" },
    { kind: "project", name: "Project", line: "A playlist of your own tracks", icon: "collections" },
    ...(inFolder ? [] : [folder]),
  ];
}

/** A folder of callouts or projects something can go in, as Move to folder shows it: its own cover, else the first inside. */
export type FolderChoice = { id: number; name: string; count: number; cover: string | null };
export const folderChoice = (f: { id: number; name: string; count: number; art: string | null; preview: { art: string | null }[] }): FolderChoice => ({ id: f.id, name: f.name, count: f.count, cover: f.art ?? f.preview.find((p) => p.art)?.art ?? null });

/** Move to folder has somewhere to go: another folder, or out of the one it's in. */
export const canMoveFolder = (folders: FolderChoice[] | undefined, current: number | null) => !!folders && (current !== null || folders.length > 0);

/** The sort menu on Callouts, in its order; the first is how the list opens. */
export const CALLOUT_SORTS = ["Receiving first", "Newest", "Most waiting", "Name"] as const;
export type CalloutSort = (typeof CALLOUT_SORTS)[number];

/** The list arrives with the receiving callout first; the other orders move the callouts and leave your folders on top. */
export function sortCallouts<T extends { name: string; at?: number; waiting?: number }>(items: T[], by: CalloutSort): T[] {
  if (by === "Receiving first") return items;
  const folders = items.filter((i) => i.at === undefined);
  const callouts = items.filter((i) => i.at !== undefined);
  const order = {
    Newest: (a: T, b: T) => b.at! - a.at!,
    "Most waiting": (a: T, b: T) => (b.waiting ?? 0) - (a.waiting ?? 0),
    Name: (a: T, b: T) => a.name.localeCompare(b.name),
  }[by];
  return [...folders, ...callouts.sort(order)];
}
