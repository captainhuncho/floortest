"use client";

import Form from "next/form";
import { useSearchParams } from "next/navigation";
import { DESK_ICON_BUTTON, DeskIcon } from "../DeskLook";
import { narrowedBy, OPEN_FILTERS, QUEUE, queueParams } from "./queueAddress";

/**
 * The Queue's search field and its Filters button. On a laptop they sit in the top bar, in place of the Search icon
 * (TopBar.tsx); below 1024px they are a full-width row over the list (SubmissionsList.tsx). The sheet itself is the
 * page's (QueueFilters.tsx), so the button only asks for it.
 */
export function QueueTools({ id, className = "" }: { id: string; className?: string }) {
  const now = queueParams(useSearchParams());
  const on = narrowedBy(now);
  return (
    <div data-queue-tools className={`flex items-center gap-1 ${className}`}>
      <Form action={QUEUE} role="search" scroll={false} className="relative flex min-w-0 flex-1 items-center">
        <input type="hidden" name="view" value="list" />
        {Object.entries(now).map(([k, v]) => (k === "q" ? null : <input key={k} type="hidden" name={k} value={v} />))}
        <DeskIcon name="search" className="pointer-events-none absolute left-3 size-[18px] text-mute" />
        {/* A new search starts the field again with its words. */}
        <input
          key={now.q ?? ""}
          id={id}
          name="q"
          type="search"
          enterKeyHint="search"
          maxLength={100}
          defaultValue={now.q ?? ""}
          aria-label="Search title, artist or sender"
          placeholder="Search title, artist or sender"
          className="min-h-11 w-full rounded-[10px] border border-transparent bg-ink-4 pl-10 pr-3 text-[16px] text-bone placeholder:text-mute"
        />
      </Form>
      <button type="button" onClick={() => window.dispatchEvent(new Event(OPEN_FILTERS))} aria-haspopup="dialog" aria-label={on ? `Filters, ${on} on` : "Filters"} className={DESK_ICON_BUTTON}>
        <DeskIcon name="sort" className="size-[21px]" />
        {on > 0 && <span aria-hidden className="absolute right-2 top-2 size-2 rounded-full bg-bone" />}
      </button>
    </div>
  );
}
