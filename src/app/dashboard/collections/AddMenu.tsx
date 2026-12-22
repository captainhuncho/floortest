"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/Kit";
import { createCollection } from "../actions/collections";
import { createFolder, fileCallout, fileProject } from "../actions/folders";
import { createProject } from "../actions/music";
import { ActionMenu } from "../ActionMenu";
import { NameSheet } from "./Folders";
import { addItems, type AddKind as Kind, type CollectionsTab as AddTab } from "./add-items";

/** The floating button sits this far above the phone's player-and-menu pair. */
const GAP = 12;

/** Height of the phone's bottom pair (mini player and menu), kept up to date; 0 from md, where it isn't shown. */
function usePairHeight() {
  const [h, setH] = useState(0);
  useLayoutEffect(() => {
    const pair = document.querySelector<HTMLElement>("[data-bottom-pair]");
    if (!pair) return;
    const read = () => setH(pair.offsetHeight);
    read();
    const ro = new ResizeObserver(read);
    ro.observe(pair);
    return () => ro.disconnect();
  }, []);
  return h;
}

/**
 * "+ Add" on Collections (owner, 20 Nov: option 66). One button per tab, the word visible next to the plus. Phones: a
 * button floating in the middle above the mini player, the menu and the safe area. From 768px: the same button in the tab
 * header, aligned right. It opens the desk's one menu (ActionMenu), each item with a short line on what it is. Callouts
 * offers Callout and Folder; Projects offers Import, Project and Folder. Each item opens the name sheet it needs (a new
 * project opens its page); Import opens the file picker (OwnerUpload). Inside a folder there's no Folder item, and a new
 * callout or project is filed into that folder.
 */
export function AddMenu({ tab, folder, canEdit, canCreate = canEdit }: { tab: AddTab; /** The folder being shown: a new project is filed into it. */ folder: number | null; /** Projects and folders (owner and A&R / Admin). */ canEdit: boolean; /** A new callout: a ticked Member too. */ canCreate?: boolean }) {
  const router = useRouter();
  const items = addItems({ tab, inFolder: folder !== null, canEdit, canCreate });
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [sheet, setSheet] = useState<Kind | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const pair = usePairHeight();
  const label = tab === "callouts" ? "Add to Callouts" : "Add to Projects";

  // Right-click on empty space (or Shift+F10 / the menu key) on the page opens this menu (FolderArea asks by event).
  useEffect(() => {
    if (!items.length) return;
    const show = () => setAnchor(button.current);
    window.addEventListener("ft:add-menu", show);
    return () => window.removeEventListener("ft:add-menu", show);
  }, [items.length]);

  if (!items.length) return null;

  const pick = (kind: Kind) => {
    // The file picker must open inside the tap for iOS Safari, so Import asks OwnerUpload straight away.
    if (kind === "import") window.dispatchEvent(new Event("ft:add-audio"));
    else setSheet(kind);
  };

  // Phones: fixed above the bottom pair and the safe area. From md: in the tab header.
  const lift = { "--add-lift": `calc(max(${pair}px, env(safe-area-inset-bottom)) + ${GAP}px)` } as React.CSSProperties;

  return (
    <div data-add-menu className="md:relative" style={lift}>
      <button
        ref={button}
        type="button"
        aria-haspopup="menu"
        aria-expanded={!!anchor}
        onClick={(e) => setAnchor(e.currentTarget)}
        className="btn-lime fixed bottom-(--add-lift) left-1/2 z-40 inline-flex h-[52px] -translate-x-1/2 items-center gap-1.5 rounded-[16px] pl-4! pr-5! text-[16px]! font-bold md:static md:h-11 md:translate-x-0 md:rounded-[13px] md:px-4! md:text-[13px]! md:font-semibold"
      >
        <Icon name="plus" className="size-[18px] md:size-4" />
        Add
      </button>
      {anchor && (
        <ActionMenu
          label={label}
          head={{ title: label }}
          entries={items.map((it) => ({ label: it.name, icon: it.icon, detail: it.line, run: () => pick(it.kind) }))}
          anchor={anchor}
          onClose={() => setAnchor(null)}
        />
      )}
      {sheet === "callout" && (
        <NameSheet
          title="New callout"
          label="Create callout"
          extra={
            <label className="flex min-h-11 items-center gap-2 text-[12px] text-mute">
              <input type="checkbox" name="activate" defaultChecked className="size-4 accent-lime" /> Send new tracks here now
            </label>
          }
          onClose={() => setSheet(null)}
          onSave={async (_name, fd) => {
            const id = await createCollection(fd);
            // Made inside a callouts folder: it lands in that folder (owner, 20 Nov: option 66 v147).
            if (id && folder) {
              const r = await fileCallout(id, folder);
              if (!r.ok) return r.error;
            }
            router.refresh();
            return null;
          }}
        />
      )}
      {sheet === "project" && (
        <NameSheet
          title="New project"
          label="Create project"
          onClose={() => setSheet(null)}
          onSave={async (name) => {
            const r = await createProject(name);
            if (!r.ok) return r.error;
            if (folder) await fileProject(r.id, folder);
            router.push(`/dashboard/projects/${r.id}`);
            return null;
          }}
        />
      )}
      {sheet === "folder" && (
        <NameSheet
          title="New folder"
          label="Create folder"
          onClose={() => setSheet(null)}
          onSave={async (name) => {
            const r = await createFolder(tab === "callouts" ? "callout" : "project", name);
            if (!r.ok) return r.error;
            router.refresh();
            return null;
          }}
        />
      )}
    </div>
  );
}
