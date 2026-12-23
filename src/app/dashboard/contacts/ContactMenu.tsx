"use client";

import { useState } from "react";
import { ActionMenu } from "../ActionMenu";
import { mailtoHref } from "@/lib/safe-links";
import { DESK_ICON_BUTTON, DeskIcon } from "../DeskLook";

/** A contact row's ··· menu: email them, or open their page (notes, replies, block). */
export function ContactMenu({ id, name, email }: { id: number; name: string; email: string }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  return (
    <>
      <button type="button" onClick={(e) => setAnchor(e.currentTarget)} aria-expanded={!!anchor} aria-haspopup="menu" aria-label={`More for ${name}`} className={DESK_ICON_BUTTON}>
        <DeskIcon name="more" />
      </button>
      {anchor && (
        <ActionMenu
          label={name}
          head={{ title: name }}
          entries={[
            // Empty when this person isn't shown the address (src/lib/sender-email.ts).
            ...(email ? [{ label: `Email ${name}`, icon: "mail" as const, detail: email, href: mailtoHref(email) }] : []),
            { label: "Open contact", icon: "people", href: `/dashboard/contacts/${id}` },
          ]}
          anchor={anchor}
          onClose={() => setAnchor(null)}
        />
      )}
    </>
  );
}
