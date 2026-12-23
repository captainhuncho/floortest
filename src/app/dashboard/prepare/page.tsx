import { trackUse } from "@/lib/usage";
import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { canMarkPlayedOut } from "@/lib/played-out-prompt";
import { toPlayer } from "@/lib/player-track";
import { fmtLength, WIDE } from "../collections/FolderPage";
import { PlayAll } from "../collections/PlayAll";
import { loadRows } from "../rows";
import { ClearKept } from "./ClearKept";
import { DownloadCrate } from "./DownloadCrate";
import { crateExtras } from "./KeptCards";
import { KeptCardsList } from "./KeptCardsList";
import { OfflineSave } from "./OfflineSave";

export const metadata = { title: "Prepare — FloorTest" };

/** A quiet text link, as Start a new batch. */
const QUIET_LINK = "inline-flex min-h-11 items-center rounded-[10px] text-[14px] font-medium text-mute underline-offset-4 transition-colors hover:text-bone hover:underline";

/**
 * The crate's cover: up to four covers from inside it, two by two. A crate with fewer than four shows the first one
 * whole; with none (or nothing kept) the box stays a plain square.
 */
function CrateCover({ arts }: { arts: string[] }) {
  if (!arts.length) return null;
  const tiles = arts.length === 4 ? arts : arts.slice(0, 1);
  return (
    <span className={`grid size-full ${tiles.length === 4 ? "grid-cols-2 grid-rows-2" : ""}`}>
      {tiles.map((src) => (
        // eslint-disable-next-line @next/next/no-img-element
        <img key={src} src={src} alt="" decoding="async" className="size-full min-h-0 object-cover" />
      ))}
    </span>
  );
}

/** The crate's top: the cover with the name, the counts and the actions beside it, or under it on phones. */
function Crate({ arts, lines, children, below }: { arts: string[]; lines: string[]; children: React.ReactNode; below: React.ReactNode }) {
  return (
    <div className="page-gutter pb-20 pt-4 sm:py-7">
      <div className="mx-auto flex w-full min-w-0 max-w-6xl flex-col gap-5">
        <div className="flex flex-col gap-4 md:flex-row md:items-end md:gap-[22px]">
          <span aria-hidden className="block aspect-square w-[min(64%,240px)] shrink-0 overflow-hidden rounded-[12px] border border-line bg-well md:w-[190px]">
            <CrateCover arts={arts} />
          </span>
          <div className="min-w-0 flex-1">
            <p className="mb-1 text-[13px] font-semibold text-mute">Prepare</p>
            <h1 className="text-[1.75rem] font-bold leading-[1.15] tracking-[-0.03em] text-bone md:text-[2.25rem]">Your crate</h1>
            {lines.map((l) => (
              <p key={l} className="mt-1 text-[0.9375rem] leading-[1.45] text-mute tnum">
                {l}
              </p>
            ))}
            {children}
          </div>
        </div>
        {below}
      </div>
    </div>
  );
}

/**
 * Your kept tracks as one crate (owner, 17 Nov: option 44; this layout, 21 Dec). Downloading is the main job, so Download
 * crate is the one main button, with shuffle and play beside it; then Save on this phone (the phone apps), the tracks
 * across the page with Mark what I played over them, and Start a new batch as a quiet link at the end.
 */
export default async function PrepareForSet() {
  const user = await requireUser();
  await trackUse(user.id, "prepare");
  const kept = await loadRows(user.id, { inSet: true, covers: true, actor: user.actor_id });
  const { status, senders, arts } = await crateExtras(user.id, kept);
  const canMark = canMarkPlayedOut(user);
  // Starting a new batch is for the owner and admins.
  const canClear = user.role !== "member";
  const n = kept.length;

  if (!n)
    return (
      <Crate arts={[]} lines={["Nothing kept yet"]} below={<OfflineSave count={0} />}>
        <p className="mt-3 text-[14px] leading-[1.5] text-mute">Tracks you keep in the Queue land here, ready to download with a playlist.</p>
        <Link href="/dashboard/review" className={`${WIDE} mt-4 md:w-auto! md:self-start md:inline-flex!`}>
          Open the Queue
        </Link>
      </Crate>
    );

  const downloaded = kept.filter((r) => r.downloaded).length;
  const playedOut = kept.filter((r) => status[r.id]?.at).length;
  // The total length only when every track has one stored.
  const length = kept.every((r) => r.duration) ? kept.reduce((sum, r) => sum + (r.duration ?? 0), 0) : 0;
  const counts = [downloaded ? `${downloaded} downloaded` : null, playedOut ? `${playedOut} played out` : null].filter(Boolean).join(" · ");

  return (
    <Crate
      arts={arts}
      lines={[`${n} kept ${n === 1 ? "track" : "tracks"}${length ? ` · ${fmtLength(length)}` : ""}`, ...(counts ? [counts] : [])]}
      below={
        <>
          <OfflineSave count={n} />
          <section aria-labelledby="tracks-h" className="flex flex-col gap-1 max-lg:[&_button]:min-h-11">
            <div className="flex min-h-11 items-center justify-between gap-3 border-b border-line">
              <h2 id="tracks-h" className="text-[14px] text-mute">
                Tracks
              </h2>
              {canMark && (
                <Link href="/dashboard/played-out" className={QUIET_LINK}>
                  Mark what I played
                </Link>
              )}
            </div>
            <KeptCardsList rows={kept} status={status} senders={senders} canMark={canMark} />
          </section>
          {canClear && (
            <div className="flex flex-col items-start border-t border-line pt-2">
              <ClearKept count={n} />
              <p className="text-[12px] leading-[1.45] text-mute">Empties Prepare. Tracks stay Kept and still count toward your desk.</p>
            </div>
          )}
        </>
      }
    >
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
        <DownloadCrate count={n} />
        <PlayAll queue={kept.map(toPlayer)} name="your crate" />
      </div>
    </Crate>
  );
}
