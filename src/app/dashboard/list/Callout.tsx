"use client";

import Link from "next/link";
import { Dialog } from "@/components/Dialog";
import { Icon, NameCover } from "@/components/Kit";
import { PlayIcon } from "@/components/Player";
import { ProfileLinks } from "@/components/ProfileLinks";
import type { Decision } from "@/lib/db";
import type { ListRow } from "./ListRows";

const ROUND = "grid size-11 shrink-0 place-items-center rounded-full border border-line bg-well text-bone transition hover:border-line-2";

/**
 * The head of the desktop List (owner, 25 Nov: "like Apple Music, with the cover for the callout there with the
 * options that make reviewing work"): the selected track's cover, large, with its name and the review options beside
 * it. The cover is the play button, as on the Queue's hero card; the rows under it have no play button of their own.
 * Before a track is selected it shows the first one. From 768px, where the desktop rows show.
 */
export function Callout({
  row: r,
  decision,
  current,
  playing,
  replying,
  onToggle,
  onDecide,
  onReply,
  onInfo,
}: {
  row: ListRow;
  decision: Decision | null;
  /** This track is the one in the player. */
  current: boolean;
  playing: boolean;
  replying: boolean;
  onToggle: () => void;
  onDecide: (d: Decision) => void;
  onReply: () => void;
  onInfo: () => void;
}) {
  const kept = decision === "kept";
  const passed = decision === "passed";
  return (
    <div data-callout={r.id} className="hidden items-end gap-6 px-2 pt-2 pb-4 md:flex">
      <button
        type="button"
        onClick={onToggle}
        aria-label={playing ? `Pause ${r.title}` : `Play ${r.title}`}
        className={`group relative size-40 shrink-0 overflow-hidden rounded-[14px] border-2 lg:size-48 ${current ? "border-lime" : "border-transparent"}`}
      >
        {r.cover ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={r.cover} alt="" draggable={false} className="size-full object-cover" />
        ) : (
          <NameCover name={r.title} size="size-full" text="text-[20px]" />
        )}
        {/* Shown on a pointer's hover and on keyboard focus; never the only way to play (the row plays too). */}
        <span aria-hidden className="absolute inset-0 grid place-items-center bg-black/35 text-white opacity-0 transition-opacity group-focus-visible:opacity-100 motion-reduce:transition-none [@media(hover:hover)]:group-hover:opacity-100">
          <PlayIcon playing={playing} className="size-7" />
        </span>
      </button>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5 pb-1">
        <p className="label">{current && playing ? "Playing" : decision ? (kept ? "Kept" : "Not for me") : "Needs review"}</p>
        <h2 className="line-clamp-2 text-[26px] font-semibold leading-[1.12] tracking-[-0.025em] text-bone [overflow-wrap:anywhere] lg:text-[30px]">{r.title}</h2>
        <p className="truncate text-[16px] text-mute">{r.artist}</p>
        <p className="truncate text-[12.5px] text-mute">{r.meta.join(" · ")}</p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onDecide("kept")}
            aria-pressed={kept}
            aria-keyshortcuts="K"
            title="Keep (K)"
            className={kept ? "inline-flex min-h-11 items-center rounded-full bg-[color-mix(in_oklab,#9be15d_14%,transparent)] px-6 text-[14px] font-semibold text-[#6aa636]" : "btn-lime min-h-11 rounded-full! px-6 text-[14px]"}
          >
            {kept ? "Kept" : "Keep"}
          </button>
          <button
            type="button"
            onClick={() => onDecide("passed")}
            aria-pressed={passed}
            aria-keyshortcuts="X"
            title="Not for me (X)"
            className={`inline-flex min-h-11 items-center rounded-full border px-5 text-[14px] font-semibold transition ${passed ? "border-line-2 bg-ink-4 text-bone" : "border-line bg-well text-bone hover:border-line-2"}`}
          >
            Not for me
          </button>
          {/* A copy added from Projects (board #406) has no one to reply to. */}
          {r.canReply !== false && (
            <button type="button" onClick={onReply} aria-pressed={replying} aria-keyshortcuts="R" aria-label={`Reply to ${r.sender}`} title="Reply (R)" className={ROUND}>
              <Icon name="reply" className="size-[18px]" />
            </button>
          )}
          <a href={`/api/tracks/${r.id}/download`} aria-label={`Download original of ${r.title}`} title="Download original" className={ROUND}>
            <Icon name="dl" className="size-[18px]" />
          </a>
          <button type="button" onClick={onInfo} aria-haspopup="dialog" aria-label={`More about ${r.title}`} title="Everything the sender added" className={ROUND}>
            <Dots />
          </button>
        </div>
      </div>
    </div>
  );
}

export function Dots() {
  return (
    <svg viewBox="0 0 24 24" className="size-5" fill="currentColor" aria-hidden>
      <circle cx="5" cy="12" r="1.9" />
      <circle cx="12" cy="12" r="1.9" />
      <circle cx="19" cy="12" r="1.9" />
    </svg>
  );
}

/** Everything the sender added with a track: their message, each thing they filled in, and who they are. */
export function TrackInfo({ row: r, onClose }: { row: ListRow | null; onClose: () => void }) {
  return (
    <Dialog open={!!r} onClose={onClose} title={r?.title ?? ""} description={r?.artist}>
      {r && (
        <div className="flex flex-col gap-4 text-[13px]">
          {r.message ? (
            <figure>
              <figcaption className="label mb-1.5">Message from {r.sender}</figcaption>
              <blockquote className="border-l-2 border-line-2 py-px pl-3 text-[14px] leading-relaxed whitespace-pre-wrap text-bone">{r.message}</blockquote>
            </figure>
          ) : (
            <p className="text-mute">No message with this track.</p>
          )}
          <dl className="divide-y divide-line border-y border-line">
            {(r.facts ?? []).map(([label, value]) => (
              <div key={label} className="flex items-baseline justify-between gap-4 py-2">
                <dt className="shrink-0 text-mute">{label}</dt>
                <dd className="min-w-0 text-right font-semibold text-bone tnum [overflow-wrap:anywhere]">{value}</dd>
              </div>
            ))}
          </dl>
          <section aria-label="Sender" className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="truncate text-[14px] font-semibold text-bone">{r.sender}</h3>
              <Link href={`/dashboard/contacts/${r.senderId}`} className="inline-flex min-h-11 shrink-0 items-center text-[12.5px] text-mute underline underline-offset-4 hover:text-bone">
                Full history →
              </Link>
            </div>
            <p className="text-mute [overflow-wrap:anywhere]">
              {r.senderEmail && `${r.senderEmail} · `}{r.senderVerified ? "Verified email" : "Unverified email"}
            </p>
            {!!r.senderLinks?.length && (
              <div className="mt-1 flex flex-wrap items-center gap-3">
                <ProfileLinks links={r.senderLinks} size={18} />
                <span className="text-[11.5px] text-mute">Links not verified</span>
              </div>
            )}
          </section>
        </div>
      )}
    </Dialog>
  );
}
