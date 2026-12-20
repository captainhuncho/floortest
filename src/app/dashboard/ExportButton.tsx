"use client";

import { useState } from "react";
import { Dialog, DIALOG_MAIN, DIALOG_QUIET } from "@/components/Dialog";
import { Icon, type IconName } from "@/components/Kit";
import { stored, useDeviceState } from "@/components/useBrowserValue";
import { FIELD_LABEL, GHOST, GHOST_TALL, LIME, LIME_SM } from "./kitButtons";

/** Where this device keeps the music folder a Rekordbox XML points at (Prepare's Download crate reads it too). */
export const KEY = "floortest.exportBase";

const exportTitle = (count: number, whole: boolean) => `Download ${count} ${whole ? "" : "kept "}track${count === 1 ? "" : "s"}`;
const EXPORT_LINE = "The original files and a playlist (M3U8) in a new folder. Senders are told their original was downloaded.";

/** The folder's name and the optional Rekordbox XML, and the address they make (none until it's ready). */
function useExport({ collectionId, whole, crateName, onDone }: { collectionId: number | null; whole: boolean; crateName?: string; onDone: () => void }) {
  const fresh = () => crateName || `FloorTest set ${new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`;
  // The music folder saved on this device, and Rekordbox XML on by default once there is one.
  const [base, setBase] = useDeviceState(() => stored(KEY), "");
  const [name, setName] = useState(fresh);
  const [xml, setXml] = useDeviceState(() => !!stored(KEY), false);
  const p = new URLSearchParams({ name: name.trim() });
  if (xml && base.trim()) p.set("base", base.trim());
  if (collectionId) p.set("collection", String(collectionId));
  if (whole && collectionId) p.set("all", "1");
  return {
    // A fresh, dated name each time it opens: every download is its own new folder.
    freshName: () => setName(fresh()),
    href: name.trim() && (!xml || base.trim()) ? `/api/export?${p}` : undefined,
    onDownload: () => {
      try {
        if (xml && base.trim()) localStorage.setItem(KEY, base.trim());
      } catch {}
      setTimeout(onDone, 300);
    },
    fields: (
      <>
        <label className="block space-y-1.5">
          <span className={FIELD_LABEL}>Name the new folder</span>
          <input className="input py-2 text-[13px] max-sm:text-[16px]" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} autoFocus data-autofocus />
        </label>
        <div className="space-y-2">
          <label className="flex items-start gap-2.5 text-[13px]">
            <input type="checkbox" checked={xml} onChange={(e) => setXml(e.target.checked)} className="mt-0.5 size-4 accent-lime" />
            <span>
              Add a Rekordbox XML
              <span className="block text-[11.5px] text-mute">Rekordbox needs to know where you&apos;ll unzip the folder.</span>
            </span>
          </label>
          {xml && (
            <input className="input py-2 font-mono text-[12px] max-sm:text-[16px]" value={base} onChange={(e) => setBase(e.target.value)} placeholder="/Users/you/Music" aria-label="Where you'll unzip the folder" />
          )}
        </div>
      </>
    ),
  };
}

/** The same choices in a window, for a callout's ··· menu. */
export function ExportDialog({ collectionId, count, crateName, onClose }: { collectionId: number; count: number; crateName: string; onClose: () => void }) {
  const form = useExport({ collectionId, whole: true, crateName, onDone: onClose });
  return (
    <Dialog
      open
      onClose={onClose}
      title={exportTitle(count, true)}
      description={EXPORT_LINE}
      actions={
        <>
          <button type="button" className={DIALOG_QUIET} onClick={onClose}>
            Cancel
          </button>
          <a href={form.href} onClick={form.onDownload} className={`${DIALOG_MAIN} ${form.href ? "" : "pointer-events-none opacity-40"}`}>
            Download
          </a>
        </>
      }
    >
      <div className="space-y-4">{form.fields}</div>
    </Dialog>
  );
}

/** "Prepare for set": downloads kept originals into a new, named folder. A Rekordbox XML is optional (it needs to know where the folder is unzipped). */
export function ExportButton({
  collectionId,
  count,
  whole = false,
  label,
  variant = "lime",
  buttonClassName,
  crateName,
  align = "right",
  showCount = true,
  icon,
}: {
  collectionId: number | null;
  count: number;
  /** The whole collection folder instead of just its kept tracks. */
  whole?: boolean;
  label?: string;
  variant?: "lime" | "ghost";
  /** Replaces the default button look (Figma full-width buttons on Prepare). */
  buttonClassName?: string;
  /** Suggested folder name (a collection's name); otherwise a dated set name. */
  crateName?: string;
  /** Which edge the panel lines up with; "start" opens rightwards on phones (for a button at the left). */
  align?: "right" | "start";
  /** Off where the count is already on the page. */
  showCount?: boolean;
  /** An icon before the label (Prepare's download button). */
  icon?: IconName;
}) {
  const [open, setOpen] = useState(false);
  const form = useExport({ collectionId, whole, crateName, onDone: () => setOpen(false) });
  const openPanel = () => {
    if (!open) form.freshName();
    setOpen((o) => !o);
  };

  return (
    <div className={buttonClassName?.includes("w-full") ? "relative w-full md:w-auto md:shrink-0" : "relative"}>
      <button className={buttonClassName ?? (variant === "lime" ? LIME_SM : GHOST)} disabled={!count} onClick={openPanel} aria-expanded={open}>
        {icon && <Icon name={icon} className="size-4" />}
        {label ?? "Prepare for set"}{showCount ? ` (${count})` : ""}
      </button>
      {open && (
        <div className={`absolute rounded-[18px] border border-line-2 bg-card text-bone ${align === "start" ? "left-0 md:left-auto md:right-0" : "right-0"} top-full z-20 mt-2 w-80 max-w-[calc(100vw-2rem)] space-y-4 p-4 shadow-pop`}>
          <div>
            <p className="text-[13px] font-semibold">{exportTitle(count, whole)}</p>
            <p className="mt-1 text-[11.5px] text-mute">{EXPORT_LINE}</p>
          </div>
          {form.fields}
          <div className="flex gap-2">
            <button type="button" className={`${GHOST_TALL} flex-1`} onClick={() => setOpen(false)}>
              Cancel
            </button>
            <a href={form.href} onClick={form.onDownload} className={`${LIME} flex-1 ${form.href ? "" : "pointer-events-none opacity-40"}`}>
              Download
            </a>
          </div>
        </div>
      )}
    </div>
  );
}
