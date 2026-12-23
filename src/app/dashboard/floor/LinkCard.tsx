"use client";

import { useToast } from "@/components/Toast";
import { CalloutShare } from "../collections/CalloutShare";
import type { ShareCardTarget } from "../collections/callout-card";
import { DESK_CARD, DESK_EYE, DESK_PRIMARY, DESK_SECONDARY, DeskIcon } from "../DeskLook";
import { DeskSwitch } from "../DeskSwitch";
import { linkShared } from "../link-shared";
import { linkCopied, linkNotCopied, linkState, type TeamDesk } from "../linkWords";
import { useLinkPause } from "../useLinkPause";

type Props = {
  link: string;
  /** The callout the link feeds, or that there is none; null when that callout has closed. */
  line: string | null;
  /** The callout Share can make a picture for. */
  card?: ShareCardTarget;
  /** The desk's name when it is a team's (a teammate sees "Ama Serwaa's link"), null on your own. */
  desk: TeamDesk;
  paused: boolean;
  pauseMessage: string;
  /** The link takes no tracks for another reason (a full desk, a closed callout); the note above says which. */
  blocked: boolean;
  /** May pause and open the link: the owner and A&R / Admins. The server checks it again. */
  canPause: boolean;
};

const SHARE = (
  <>
    <DeskIcon name="share" />
    Share link
  </>
);

/** The desk's link: its address, where it leads, the switch that opens or pauses it, Share and Copy. */
export function LinkCard({ link, line, card, desk, paused: serverPaused, pauseMessage, blocked, canPause }: Props) {
  const toast = useToast();
  const { paused, busy, flip } = useLinkPause(serverPaused, pauseMessage, desk);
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
  const state = !paused && blocked ? null : linkState(desk, paused);
  return (
    <section id="your-link" aria-labelledby="link-h" className={`${DESK_CARD} flex scroll-mt-20 flex-col gap-2 p-4`}>
      <h2 id="link-h" className={`${DESK_EYE} wrap-anywhere`}>
        {desk ? `${desk}’s link` : "Your link"}
      </h2>
      <p className="select-all break-all text-[17px] [font-family:ui-monospace,SFMono-Regular,Menlo,monospace]">{pretty}</p>
      {line && <p className="break-words text-[14px] text-mute">{line}</p>}
      {canPause && (
        <div className="flex min-h-11 items-center gap-3">
          <span aria-hidden className="flex-1 font-semibold">
            Open for tracks
          </span>
          <DeskSwitch on={!paused} label="Open for tracks" busy={busy} onClick={flip} />
        </div>
      )}
      {state && <p className="text-[14px] text-mute wrap-anywhere">{state}</p>}
      <div className="mt-1.5 flex flex-wrap gap-3">
        {card ? (
          <CalloutShare collectionId={card.collectionId} collectionName={card.collectionName} link={link} trigger={{ label: "Share link", className: `${DESK_PRIMARY} flex-1 whitespace-nowrap`, content: SHARE }} />
        ) : (
          <button type="button" onClick={share} className={`${DESK_PRIMARY} flex-1 whitespace-nowrap`}>
            {SHARE}
          </button>
        )}
        <button type="button" onClick={copy} className={`${DESK_SECONDARY} flex-1 whitespace-nowrap`}>
          <DeskIcon name="copy" />
          Copy link
        </button>
      </div>
    </section>
  );
}
