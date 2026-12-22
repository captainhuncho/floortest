"use client";

import { useState } from "react";
import { ActionMenu } from "../ActionMenu";
import { DeskIcon } from "../DeskLook";
import { CALLOUT_SORTS, sortCallouts, type CalloutSort } from "./add-items";
import { CollectionsBar } from "./CollectionsTabs";
import { FolderList } from "./FolderList";

type Item = { key: string; name: string; node: React.ReactNode; /** When the callout was made; a folder has none. */ at?: number; waiting?: number };

/** The Callouts tab: the tabs with the sort beside them, then the folders and callouts in that order. */
export function CalloutList({ items, label, add, crumb, empty }: { items: Item[]; label: string; add?: React.ReactNode; /** The folder being shown, with the way back. */ crumb?: React.ReactNode; empty: React.ReactNode }) {
  const [by, setBy] = useState<CalloutSort>("Receiving first");
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const sort = items.some((i) => i.at !== undefined) && (
    <button type="button" onClick={(e) => setMenu(e.currentTarget)} aria-haspopup="menu" aria-expanded={!!menu} aria-label={`Sort callouts, ${by}`} className="flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-[10px] px-2 text-[14px] text-mute transition-colors hover:text-bone">
      <DeskIcon name="sort" />
      <span className="whitespace-nowrap max-md:hidden">{by}</span>
    </button>
  );
  return (
    <>
      <CollectionsBar on="callouts" sort={sort} add={add} />
      {crumb}
      <FolderList items={sortCallouts(items, by)} label={label} empty={empty} />
      {menu && <ActionMenu label="Sort callouts" head={{ title: "Sort callouts" }} entries={CALLOUT_SORTS.map((s) => ({ label: s, icon: "check", checked: s === by, run: () => setBy(s) }))} anchor={menu} onClose={() => setMenu(null)} />}
    </>
  );
}
