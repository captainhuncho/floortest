"use client";

import { useTransition } from "react";
import { setActiveCollection } from "../actions/collections";
import { DESK_LINK } from "../DeskLook";

/** In the closed-collection notice: points the link at a collection that is open. */
export function SwitchCollection({ id, name }: { id: number; name: string }) {
  const [pending, start] = useTransition();
  return (
    <button className={`${DESK_LINK} text-left disabled:opacity-45`} disabled={pending} onClick={() => start(() => setActiveCollection(id))}>
      {pending ? "Switching…" : `Send new tracks to ${name}`}
    </button>
  );
}
