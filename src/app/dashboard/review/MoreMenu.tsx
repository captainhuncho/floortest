"use client";

import { useState } from "react";
import { useToast } from "@/components/Toast";
import { ActionMenu, type MenuEntry } from "../ActionMenu";
import { DESK_ICON_BUTTON, DeskIcon, type DeskIconName } from "../DeskLook";
import { useStep, type Step } from "./QueueState";

/** Brings a part of the page lower down into view without a slide when motion is reduced. */
function reveal(el: Element) {
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  el.scrollIntoView({ block: "center", behavior: reduce ? "auto" : "smooth" });
}

/**
 * Goes to a control of the open track, looked up inside that track's own card and never across the page. Details opens
 * first when the control is inside it. An opener (marked data-more) is pressed, so its form opens with the cursor in
 * it; anything else takes focus.
 */
function goTo(card: ParentNode, selector: string) {
  const details = card.querySelector<HTMLDetailsElement>("details[data-panel-details]");
  const el = card.querySelector<HTMLElement>(selector);
  if (!el) return;
  if (details?.contains(el)) details.open = true;
  reveal(el);
  if (!el.dataset.more) return el.focus({ preventScroll: true });
  // The opener gives way to its form: the cursor goes to the form's first field.
  const around = el.parentElement;
  el.click();
  requestAnimationFrame(() => around?.querySelector<HTMLElement>("input, textarea")?.focus({ preventScroll: true }));
}

/** `to`: the control on the open track's card this item goes to. `run`: what it does itself (Reply, Download, Copy link). */
type Item = { label: string; icon: DeskIconName; to?: string; run?: () => void; danger?: boolean };

/**
 * More, above the hero card (direction D, 20 Nov), in the desk's one menu. It opens with the moves through the Queue
 * (Previous track, Next track, Undo last decision), which have no button of their own on a phone. Every other item goes
 * to something the open track's card already shows (the private note, Played out, Move, Details, Report), and an item
 * whose control isn't on the card (a track that isn't kept has no Played out) is left out. Copy link copies this track's
 * own Queue address.
 */
export function MoreMenu({ trackId, href, onReply, download, prev = null, next = null }: { trackId: number; href: string; onReply?: () => void; download?: string; prev?: Step; next?: Step }) {
  const step = useStep(trackId);
  // The open track's card (the only place the menu looks for a control) and the items whose control is on it, read when the menu opens.
  const [open, setOpen] = useState<{ anchor: HTMLElement; title: string; entries: MenuEntry[] } | null>(null);
  const toast = useToast();

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(new URL(href, window.location.origin).href);
      toast.show({ message: "Link copied. It opens this track for people on this desk." });
    } catch {
      toast.show({ message: "Couldn't copy the link. Copy it from the address bar.", tone: "error" });
    }
  };

  // Compact card (owner, 19 Nov): only Keep and Not for me sit on the card; every other call is in here.
  const all: (Item | "-")[] = [
    ...(prev ? [{ label: "Previous track", icon: "prev" as const, run: () => step(prev) }] : []),
    ...(next ? [{ label: "Next track", icon: "next" as const, run: () => step(next) }] : []),
    // The same undo as U and the message's own button; it says so when there is nothing left to undo.
    { label: "Undo last decision", icon: "jumpBack", run: () => void (toast.undoLatest() || toast.show({ message: "Nothing to undo." })) },
    "-",
    ...(onReply ? [{ label: "Reply", icon: "reply" as const, run: onReply }] : []),
    ...(download ? [{ label: "Download", icon: "dl" as const, run: () => window.location.assign(download) }] : []),
    { label: "Add a note", icon: "note", to: "[data-more=note], #note-body" },
    { label: "Played out", icon: "check", to: "[data-more=played], [data-played-out]" },
    "-",
    { label: "Shortlist", icon: "star", to: "[data-more=shortlist]" },
    { label: "Comment for the team", icon: "chat", to: `#comment-${trackId}` },
    "-",
    { label: "Move", icon: "folder", to: `#move-${trackId}` },
    { label: "Copy link", icon: "link", run: () => void copy() },
    { label: "Details", icon: "info", to: "details[data-panel-details] summary" },
    "-",
    { label: "Report", icon: "shield", to: "[data-more=report]" },
    { label: "Delete", icon: "trash", to: "[data-more=delete]", danger: true },
  ];
  const show = (anchor: HTMLElement) => {
    const card = anchor.closest("#review-card");
    const entries = all.flatMap((item): MenuEntry[] => {
      if (item === "-") return [item];
      const { to, run, ...look } = item;
      if (run) return [{ ...look, run }];
      return card && to && card.querySelector(to) ? [{ ...look, run: () => goTo(card, to) }] : [];
    });
    setOpen({ anchor, title: card?.querySelector("h2")?.textContent?.trim() || "More", entries });
  };
  return (
    <div className="relative">
      <button type="button" onClick={(e) => show(e.currentTarget)} aria-expanded={!!open} aria-haspopup="menu" aria-label="More" className={DESK_ICON_BUTTON}>
        <DeskIcon name="more" />
      </button>
      {open && <ActionMenu label="More" head={{ title: open.title }} entries={open.entries} anchor={open.anchor} onClose={() => setOpen(null)} />}
    </div>
  );
}
