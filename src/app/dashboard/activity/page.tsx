import { EmptyState } from "@/components/Feedback";
import { trackUse } from "@/lib/usage";
import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { atLeast } from "@/lib/account-members";
import { ACTIVITY_VIEWS, deskEvents, EVENT_LABELS, pickView, type ActivityView } from "@/lib/activity-log";
import { auditWhat, recentAudit } from "@/lib/audit";
import { prefsForView } from "@/lib/notify";
import { teamSize } from "@/lib/team";
import { Icon } from "@/components/Kit";
import { FilterMenu } from "@/app/dashboard/list/FilterMenu";
import { teamDesk, theLink, type TeamDesk } from "../linkWords";
import { SetLog, type LogEntry } from "./SetLog";

export const metadata = { title: "Activity — FloorTest" };

type Key = ActivityView;

/** Empty: one sentence on what will appear, and the one thing that makes it appear. */
const emptyOf = (desk: TeamDesk): Record<Key, { text: string; action: string; href: string }> => ({
  you: { text: "What's done on your desk shows up here, newest first: keeps, replies, settings.", action: "Start reviewing", href: "/dashboard/review?view=queue" },
  all: { text: `Everything that happens on your desk shows up here, starting with the first track someone sends to ${theLink(desk)}.`, action: `Share ${theLink(desk)}`, href: "/dashboard/floor" },
  decisions: { text: "Every Keep and Not for me shows up here as you review.", action: "Start reviewing", href: "/dashboard/review?view=queue" },
  signals: { text: "What senders see from you shows up here: listens, downloads and replies.", action: "Start reviewing", href: "/dashboard/review?view=queue" },
  intake: { text: `Tracks show up here as they arrive through ${theLink(desk)}.`, action: `Share ${theLink(desk)}`, href: "/dashboard/floor" },
});

export default async function Activity({ searchParams }: { searchParams: Promise<{ f?: string }> }) {
  const user = await requireUser();
  await trackUse(user.id, "activity");
  const f = (await searchParams).f;
  const filter = pickView(f);
  const key = filter[0];
  const types = filter[2];
  const teammate = user.actor_id !== user.id;
  // Someone with no name beside it was the account itself: "You" to the holder, the account's name to a teammate.
  const holder = teammate ? user.name : "You";
  const [prefs, team, mine, events] = await Promise.all([
    prefsForView(user.id),
    teamSize(user.id),
    key === "you" ? recentAudit(user.id, 300, { teammate, runsDesk: atLeast(user.role, "admin") }) : [],
    key === "you"
      ? []
      : deskEvents(user.id, types, { limit: 200 }),
  ]);
  const trackHref = (id: number | null) => (id ? `/dashboard/review?view=queue&s=all&t=${id}` : null);

  const entries: LogEntry[] =
    key === "you"
      ? mine.map((r) => ({
          key: `a${r.id}`,
          at: Number(r.created_at),
          what: auditWhat(r),
          object: r.detail || null,
          href: r.detail ? trackHref(r.track_id) : null,
          who: r.unnamed ? null : (r.actor_name ?? holder),
        }))
      : events.map((e) => ({
          key: `e${e.id}`,
          at: Number(e.created_at),
          what: EVENT_LABELS[e.type],
          object: e.track_title && e.type !== "note" && e.type !== "reply" ? e.track_title : null,
          href: e.track_title ? trackHref(e.track_id) : null,
          note: e.type === "moved" || e.type === "submitted" ? [e.type === "submitted" ? null : e.sender_name, e.detail].filter(Boolean).join(" · ") || null : e.sender_name,
          quote: e.type === "note" || e.type === "reply" ? e.detail : null,
          // Arrivals are the sender's doing, auto-deletes the desk's own rules; the rest someone on the desk did.
          who: e.type === "submitted" ? e.sender_name : e.type === "expired" ? "Automatic" : (e.actor_name ?? holder),
        }));
  const empty = emptyOf(teamDesk(user))[key];

  return (
    <div className="page-gutter py-4 sm:py-7">
      <div className="mx-auto flex w-full max-w-3xl min-w-0 flex-col gap-4">
        <Link href="/dashboard/settings" className="tap-text -ml-0.5 inline-flex w-fit items-center gap-1.5 text-[12px] text-mute hover:text-bone md:hidden">
          <Icon name="chev" className="size-3.5 rotate-180" />
          <span>
            <span className="sr-only">Back to </span>Settings
          </span>
        </Link>
        <header>
          <div className="flex items-center justify-between gap-4">
            <h1 className="text-[26px] font-bold leading-tight tracking-[-0.03em] text-bone lg:text-[34px]">Activity</h1>
            {/* The first view shows what everyone on the desk did, so a desk with a team calls it Team actions (owner, 23 Dec). */}
            <FilterMenu
              label="Filter"
              showValue
              options={ACTIVITY_VIEWS.map(([k, label]) => ({ label: k === "you" && team > 0 ? "Team actions" : label, href: k === "you" ? "/dashboard/activity" : `/dashboard/activity?f=${k}`, active: k === key }))}
            />
          </div>
          {/* One sentence for every view (owner, 20 Dec), left out for what senders were told, where it isn't true. */}
          {key !== "signals" && (
            <p className="mt-1 text-[14px] leading-snug text-mute lg:text-[15px]">
              {!teammate ? "Everything done on your desk, newest first." : `Everything done on this desk, newest first.${key === "you" ? " The account holder's sign-ins and settings aren't shown." : ""}`}
            </p>
          )}
        </header>
        {entries.length ? (
          <SetLog entries={entries} tz={prefs.tz} />
        ) : (
          <EmptyState icon="activity" action={{ href: empty.href, label: empty.action }}>
            {empty.text}
          </EmptyState>
        )}
      </div>
    </div>
  );
}
