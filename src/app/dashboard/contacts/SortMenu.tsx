"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ActionMenu } from "../ActionMenu";
import { DeskIcon } from "../DeskLook";

/** "Sorted by Recent" above the People list: a menu of the orders, each at its own address so the search and filter stay. */
export function SortMenu({ options }: { options: { label: string; href: string; on: boolean }[] }) {
  const router = useRouter();
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const current = options.find((o) => o.on) ?? options[0];
  return (
    <>
      <button type="button" onClick={(e) => setMenu(e.currentTarget)} aria-haspopup="menu" aria-expanded={!!menu} className="-mx-2 flex min-h-11 items-center gap-1.5 rounded-[10px] px-2 text-[14px] text-mute transition-colors hover:text-bone">
        Sorted by {current.label}
        <DeskIcon name="down" className="size-4" />
      </button>
      {menu && (
        <ActionMenu
          label="Sort people"
          head={{ title: `Sorted by ${current.label}` }}
          entries={options.map((o) => ({ label: o.label, icon: "check", checked: o.on, run: () => router.push(o.href, { scroll: false }) }))}
          anchor={menu}
          onClose={() => setMenu(null)}
        />
      )}
    </>
  );
}
