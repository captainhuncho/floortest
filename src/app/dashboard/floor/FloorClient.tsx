"use client";

import { useToast } from "@/components/Toast";
import { PlayIcon, usePlayer, type PlayerTrack } from "@/components/Player";
import { linkShared } from "../link-shared";
import { linkCopied, linkName, linkNotCopied, theLink, type TeamDesk } from "../linkWords";
import { CalloutShare } from "../collections/CalloutShare";
import type { ShareCardTarget } from "../collections/callout-card";
import { QUIET } from "./Crates";

const SHARE_ICON = (
  <svg viewBox="0 0 24 24" aria-hidden className="size-[15px]" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
    <path d="M12 15V4M8 8l4-4 4 4M5 12v6.5A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5V12" />
  </svg>
);

// The icon alone on phones; the word beside it from 1024px, where the row sits by the greeting.
const SHARE_CONTENT = (
  <>
    {SHARE_ICON}
    <span className="hidden lg:inline">Share</span>
  </>
);

/**
 * The receiving link as one dashed row (Design's option 41, 16 Nov): the address, Copy and Share.
 * With a callout to offer (owner, 10 Nov), Share opens the card sheet, which can still share the plain link.
 * `desk` is the desk's name when it is a team's, null on your own: the copy messages don't call a team's link yours.
 */
export function LinkRow({ link, card, desk }: { link: string; card?: ShareCardTarget; desk: TeamDesk }) {
  const toast = useToast();
  const pretty = link.replace(/^https?:\/\//, "");
  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      linkShared();
      toast.show({ message: linkCopied(desk) });
    } catch {
      toast.show({ message: linkNotCopied(desk, pretty), tone: "error" });
    }
  }
  async function share() {
    if (!navigator.share) return copy();
    try {
      await navigator.share({ title: "Send me your music", url: link });
      linkShared();
    } catch {
      // Closing the share sheet isn't an error worth saying anything about.
    }
  }
  return (
    <div className="flex min-h-12 flex-wrap items-center gap-x-2.5 rounded-[14px] border border-dashed border-field py-0.5 pl-3.5 pr-1 text-[13px]">
      {/* A team desk's name can be long: it has a line of its own, so the address keeps its room. */}
      <span className={desk ? "basis-full pr-2.5 pt-2 text-bone wrap-anywhere" : "shrink-0 text-bone"}>{linkName(desk)}</span>
      <span className="min-w-0 flex-1 truncate text-mute">{pretty}</span>
      <button type="button" onClick={copy} aria-label={`Copy ${theLink(desk)}, ${pretty}`} className={QUIET}>
        Copy
      </button>
      {card ? (
        <CalloutShare collectionId={card.collectionId} collectionName={card.collectionName} link={link} trigger={{ label: `Share ${theLink(desk)} or a card`, className: QUIET, content: SHARE_CONTENT }} />
      ) : (
        <button type="button" onClick={share} aria-label={`Share ${theLink(desk)}`} className={QUIET}>
          {SHARE_CONTENT}
        </button>
      )}
    </div>
  );
}

/** Play all, on the Kept crate: this week's kept tracks go to the player, newest first. The words show from 1024px. */
export function PlayAllKept({ tracks }: { tracks: PlayerTrack[] }) {
  const { play } = usePlayer();
  return (
    <button type="button" onClick={() => play(tracks[0], tracks)} aria-label="Play all kept tracks" className={QUIET}>
      <PlayIcon playing={false} className="size-3.5" />
      <span className="hidden lg:inline">Play all</span>
    </button>
  );
}
