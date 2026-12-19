import Link from "next/link";
import { Suspense } from "react";
import { atLeast, canApprove, heldReplies } from "@/lib/account-members";
import { requireUser, viewingAs } from "@/lib/auth";
import { now, q } from "@/lib/db";
import { activeCollectionForView, calloutBlock, capacityForView, collectionsForView, isClosed, isPaused } from "@/lib/desk";
import { newByCallout } from "@/lib/desk-menu";
import { calloutLine, closesSoon, dayMonth, greetingFor, minutesToListen, mostNew, STALE_DAYS, weekday } from "@/lib/floor-week";
import { fmtDay } from "@/lib/format";
import { showsGettingStarted } from "@/lib/getting-started";
import { APP_URL } from "@/lib/mail";
import { localHour, prefsForView } from "@/lib/notify";
import { playedOutPrompt } from "@/lib/played-out-prompt";
import { homeStats } from "@/lib/stats";
import { trackUse } from "@/lib/usage";
import { shareCardTarget } from "../collections/callout-card";
import { DESK_CARD, DESK_COLUMN, DESK_EYE, DESK_LINK, DESK_ROW, DeskCount, DeskCover, DeskIcon, DeskLinkRow, DeskNote } from "../DeskLook";
import { VerifyLine } from "../VerifyBanner";
import { LinkCard } from "./LinkCard";
import { Onboarding, OnboardingSkeleton } from "./Onboarding";
import { PlayedOutCard } from "./PlayedOutCard";
import { SwitchCollection } from "./SwitchCollection";

export const metadata = { title: "Floor — FloorTest" };

const DAY_MS = 86_400_000;
const QUEUE = "/dashboard/review?view=queue";

/**
 * The Floor (new design, 19 Dec): what needs you this week, then your link. The greeting and one counting line; then, in
 * one column or two on laptops, anything stopping the link, Monday's played-out question, the callout with new tracks and
 * one row per thing that needs you; beside them the link with its switch, and Contacts, Activity, Analytics and How it
 * works. A new desk gets Getting started instead of rows. The counting rules are in lib/floor-week, shared in words
 * with the phone app.
 */
export default async function TheFloor({ searchParams }: { searchParams: Promise<{ welcome?: string; desk?: string }> }) {
  const user = await requireUser();
  const t = now();
  // Everything below is independent, so it all goes to the database at once.
  const [, sp, prefs, collections, active, cap, waitingRow, fresh, view, held, approver] = await Promise.all([
    trackUse(user.id, "floor"),
    searchParams,
    prefsForView(user.id),
    collectionsForView(user.id),
    activeCollectionForView(user.active_collection_id),
    capacityForView(user.id, user.plan),
    q.get<{ total: number; stale: number; known: number; seconds: number | null }>(
      `SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE created_at < ?) AS stale, COUNT(duration) AS known, SUM(duration) AS seconds
       FROM tracks WHERE user_id = ? AND deleted_at IS NULL AND decision IS NULL`,
      t - STALE_DAYS * DAY_MS,
      user.id,
    ),
    newByCallout(user.id),
    viewingAs(),
    heldReplies(user),
    canApprove(user),
  ]);
  const tz = prefs.tz;
  const [stats, weekend] = await Promise.all([homeStats(user.id, tz), playedOutPrompt({ ...user, tz })]);

  const waiting = { total: Number(waitingRow?.total ?? 0), stale: Number(waitingRow?.stale ?? 0), known: Number(waitingRow?.known ?? 0), seconds: Number(waitingRow?.seconds ?? 0) };
  const kept = collections.reduce((n, c) => n + c.kept, 0);
  // A desk that has never had a track: sharing the link is the first job.
  const newDesk = !!sp.welcome || (!waiting.total && !kept && stats.receivedWeek + stats.receivedPrev === 0 && !stats.listenedSample);
  const member = user.role === "member";
  // Buttons that change the desk are the owner's and admins', and never shown in an admin's read-only view.
  const canFix = !member && !view;
  const paused = isPaused(user);
  const closed = !!active && isClosed(active);

  // The greeting is for the person looking; the public name can be a stage name, so the first name is used.
  const deskFirst = user.first_name?.trim() || user.name.split(/\s+/)[0];
  const guest = user.actor_id !== user.id;
  const first = guest ? user.actor_name.split(/\s+/)[0] : deskFirst;

  const recent = waiting.total - waiting.stale;
  const closing = closesSoon(active ?? undefined, t, tz);
  const heldWords = approver ? `${held.length === 1 ? "reply" : "replies"} waiting for your approval` : "of your replies waiting for approval";
  const rows = newDesk
    ? []
    : [
        recent > 0 && <DeskLinkRow key="waiting" href={QUEUE} strong lead={<DeskCount n={recent} />} title="waiting to review" />,
        waiting.stale > 0 && <DeskLinkRow key="stale" href={QUEUE} strong lead={<DeskCount n={waiting.stale} late />} title="waiting over a week" />,
        held.length > 0 && <DeskLinkRow key="held" href="/dashboard/settings/team" strong lead={<DeskCount n={held.length} />} title={heldWords} />,
        active && closing && (
          <DeskLinkRow
            key="closing"
            href={`/dashboard/collections/${active.id}`}
            strong
            lead={<DeskCover src={null} name={active.name} className="size-[34px] rounded-md bg-ink-4! text-[11px]" />}
            title={`${active.name} ${closing}`}
          />
        ),
        kept > 0 && <DeskLinkRow key="kept" href="/dashboard/prepare" strong lead={<DeskCount n={kept} />} title="kept, go to Prepare" />,
      ].filter(Boolean);
  const minutes = minutesToListen(waiting);
  // Analytics isn't open to Members, so their week stays here (19 Dec).
  const showWeek = member && !newDesk && stats.receivedWeek + stats.keptWeek + stats.receivedPrev > 0;
  const banner = newDesk ? null : mostNew(collections, fresh);
  const openAlternative = collections.find((c) => !isClosed(c) && c.id !== active?.id);
  const start = showsGettingStarted(user, !!view) && (
    <Suspense fallback={<OnboardingSkeleton />}>
      <Onboarding user={user} />
    </Suspense>
  );

  return (
    <div data-desk-page className={`desk-look ${DESK_COLUMN} pb-10`}>
      {sp.desk === "ended" && (
        <div role="alert" className="mb-4">
          <DeskNote icon="info" tone="text-danger">
            You don&apos;t have access to that team&apos;s desk any more, so nothing was changed. This is your own desk.
          </DeskNote>
        </div>
      )}
      {!view && !user.email_verified_at && <VerifyLine email={user.email} />}
      <header>
        <p className={DESK_EYE}>
          {weekday(t, tz)} {dayMonth(t, tz)}
        </p>
        <h1 className="my-1 break-words text-[34px] font-bold leading-[1.1] tracking-[-0.02em]">{newDesk ? `Welcome, ${first}` : `${greetingFor(localHour(tz))}, ${first}`}</h1>
        <p className="text-mute">
          {newDesk ? (
            "Your first track arrives when someone has your link."
          ) : rows.length === 0 ? (
            "Nothing waiting. You're caught up."
          ) : (
            <>
              {rows.length} {rows.length === 1 ? "thing" : "things"} this week
              {minutes !== null && (
                <>
                  {" · "}
                  <span className="text-bone">{minutes} min to listen</span>
                </>
              )}
            </>
          )}
        </p>
      </header>

      <div className="mt-[18px] grid grid-cols-1 items-start gap-4 lg:grid-cols-2 lg:gap-5">
        <div className="flex min-w-0 flex-col gap-4">
          {paused ? (
            <DeskNote icon="pauseRing">Your link is paused{user.pause_until ? ` until ${fmtDay(user.pause_until, tz)}` : ""}.</DeskNote>
          ) : active && closed ? (
            <DeskNote icon="info" tone="text-danger">
              <p className="break-words">
                {active.name} closed{active.closes_at ? ` on ${fmtDay(active.closes_at, tz)}` : ""}. Nobody can send you music right now.
              </p>
              {/* Pointing the link elsewhere is for the owner and admins. */}
              {canFix &&
                (openAlternative ? (
                  <SwitchCollection id={openAlternative.id} name={openAlternative.name} />
                ) : (
                  <Link href="/dashboard/collections" className={DESK_LINK}>
                    New collection
                  </Link>
                ))}
            </DeskNote>
          ) : null}
          {cap.full && (
            <DeskNote icon="info" tone="text-danger">
              {/* Every track that isn't deleted counts toward the limit, so room comes from clearing tracks you're done with. */}
              <p>
                Your desk is full: {cap.used.toLocaleString("en-GB")} of {cap.limit.toLocaleString("en-GB")} tracks, so your link has stopped taking new ones. Download your kept tracks, then clear them.
              </p>
              <Link href="/dashboard/prepare" className={DESK_LINK}>
                Open Prepare
              </Link>
            </DeskNote>
          )}
          {weekend && <PlayedOutCard titles={weekend.tracks.map((x) => x.title)} readOnly={!!view} />}
          {banner && (
            <Link
              href={`/dashboard/collections/${banner.callout.id}`}
              className="flex min-h-14 items-center gap-3 rounded-[14px] bg-(--desk-banner) px-4 py-2 text-[18px] font-bold text-(--desk-on-banner) transition-opacity hover:opacity-90"
            >
              <span className="shrink-0 rounded-xl bg-(--desk-on-banner) px-[9px] py-[3px] text-[13px] font-semibold text-(--desk-banner-chip) tnum">{banner.n} new</span>
              <span className="min-w-0 flex-1 break-words">{banner.callout.name}</span>
              <DeskIcon name="chev" />
            </Link>
          )}
          {rows.length > 0 && (
            <section aria-label="This week" className={DESK_CARD}>
              {rows}
            </section>
          )}
          {/* Only the account owner on their own desk sees Getting started: not team members, not an admin in View as. */}
          {start}
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          <LinkCard
            link={`${APP_URL}/${user.handle}`}
            line={calloutLine(active ?? undefined, t, tz)}
            card={shareCardTarget({ isOwner: user.role === "owner", viewingAs: !!view, active, blocked: !!calloutBlock(user, active ?? undefined, cap.full) })}
            owner={guest ? deskFirst : undefined}
            paused={paused}
            pauseMessage={user.pause_message}
            blocked={cap.full || closed}
            canPause={canFix}
          />
          {showWeek && (
            <section aria-label="Your week" className={DESK_CARD}>
              <div className={DESK_ROW}>
                <DeskIcon name="bars" className="size-[22px]" />
                <span className="min-w-0 flex-1">
                  <span className="block">Your week</span>
                  <span className="block text-[14px] text-mute">
                    {stats.receivedWeek} {stats.receivedWeek === 1 ? "track" : "tracks"} in · {stats.keptWeek} kept
                  </span>
                </span>
              </div>
            </section>
          )}
          <nav aria-label="More" className={DESK_CARD}>
            <DeskLinkRow href="/dashboard/contacts" lead={<DeskIcon name="people" className="size-[22px]" />} title="Contacts" />
            <DeskLinkRow href="/dashboard/activity" lead={<DeskIcon name="activity" className="size-[22px]" />} title="Activity" />
            {/* For the owner and A&R / Admins, as the Analytics page itself requires. */}
            {atLeast(user.role, "admin") && <DeskLinkRow href="/dashboard/analytics" lead={<DeskIcon name="bars" className="size-[22px]" />} title="Analytics" />}
            <DeskLinkRow href="/dashboard/how-it-works" lead={<DeskIcon name="help" className="size-[22px]" />} title="How it works" />
          </nav>
        </div>
      </div>
    </div>
  );
}
