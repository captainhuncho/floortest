import { after } from "next/server";
import { PlayerProvider } from "@/components/Player";
import { LivePulse } from "@/components/LivePulse";
import { ToastProvider } from "@/components/Toast";
import { requireUser, viewingAs, currentPerson } from "@/lib/auth";
import { switchOn } from "@/lib/switches";
import { capacityForView, isPaused, waitingCount } from "@/lib/desk";
import { menuGroups } from "@/lib/desk-menu";
import { purgeExpired } from "@/lib/retention";
import { notificationsFor } from "@/lib/notifications";
import { liveNoticeFor, noticeWindow } from "@/lib/site-notices";
import { NoticeStrip } from "./NoticeStrip";
import { Sidebar } from "./Sidebar";
import { FeedbackAsk } from "./FeedbackButton";
import { MobileTabBar } from "./MobileTabBar";
import { BottomPair } from "./BottomPair";
import { MiniPlayer, PlayerBar } from "./PlayerBars";
import { PlayerExpanded } from "./PlayerExpanded";
import { TopBar } from "./TopBar";
import { DeskBar } from "./DeskBar";
import { DESK_COLUMN, DeskIcon } from "./DeskLook";
import { PageFrame } from "./PageFrame";
import { teamDesk } from "./linkWords";
import { atLeast, teamsFor } from "@/lib/account-members";
import { feedbackAskDue } from "@/lib/feedback";
import { currentTheme, themeClass } from "@/lib/theme";
import { SkipLink } from "@/components/SkipLink";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const [user, view, theme] = await Promise.all([requireUser(), viewingAs(), currentTheme()]);
  // The Terms tick is checked in requireUser (src/lib/auth.ts), before the desk opens.
  // Retention cleanup runs after the response, so it never slows a page down.
  after(() => purgeExpired().catch((e) => console.error("[purge]", e)));
  // Not awaited: the menu's callouts and projects arrive after the page (Sidebar), so they never hold one up.
  const groups = menuGroups(user);
  // All of the desk's reads at once (speed phase 1: the feedback ask and the send switch used to wait for the rest).
  const [needsReview, cap, notices, teams, me, askFeedback, canSend, siteNotice] = await Promise.all([
    waitingCount(user),
    capacityForView(user.id, user.plan),
    notificationsFor(user),
    view ? Promise.resolve([]) : teamsFor(user.actor_id),
    currentPerson(),
    // The one-time "How's FloorTest working for you?" (lib/feedback-ask): the person's, never in an admin view.
    view ? Promise.resolve(false) : feedbackAskDue(user.actor_id),
    user.role !== "member" ? switchOn("send_music", user) : Promise.resolve(false),
    // Ops → Notices: one cached read (lib/site-notices), not rendered once the person closed it, never in an admin view.
    view ? Promise.resolve(null) : liveNoticeFor(user.actor_id),
  ]);

  return (
    <div id="theme-root" className={themeClass(theme)}>
    <SkipLink />
    <PlayerProvider>
      <ToastProvider>
        {/* The screen, less the Preview strip on the test link (app/layout.tsx); on the live site that is 0. */}
        <div className="md:grid md:h-[calc(100dvh-var(--preview-strip,0px))] lg:grid-cols-[auto_1fr]">
          <Sidebar canViewAnalytics={atLeast(user.role, "admin")} needsReview={needsReview} canSend={canSend} groups={groups} cap={cap} paused={isPaused(user)} desk={teamDesk(user)} />
          {/* The page column. From 768px the player floats inside it, so it never runs under the menu. */}
          <div className="relative min-w-0 md:h-[calc(100dvh-var(--preview-strip,0px))]">
          <main id="main" className="min-w-0 pb-48 md:h-full md:overflow-y-auto md:pb-28">
            <TopBar notices={notices} canSend={canSend} linkOff={cap.full ? "full" : isPaused(user) ? "paused" : null} desk={teamDesk(user)} />
            {/* Ops → Notices: a live notice, times in the signed-in person's own zone. Plain text. */}
            {!view && siteNotice && (
              <NoticeStrip id={siteNotice.id} title={siteNotice.title} detail={siteNotice.detail} href={siteNotice.href} when={noticeWindow(siteNotice, (me ?? user).tz)} />
            )}
            {view && (
              <div className={`desk-look ${DESK_COLUMN} pb-4`}>
                <div role="alert" className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-danger/60 bg-card px-4 py-2 text-[15px]">
                  <DeskIcon name="info" className="size-5 text-danger" />
                  <span className="min-w-0 flex-1 basis-60 py-1.5">
                    <span className="font-semibold text-danger">Admin view</span> · You&apos;re seeing @{view.handle}&apos;s desk. Read-only: changes are blocked.
                  </span>
                  {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- a route handler that ends the admin view, so a full navigation */}
                  <a href="/dashboard/exit-view" className="inline-flex min-h-11 items-center font-semibold text-danger underline underline-offset-4">
                    Exit view
                  </a>
                </div>
              </div>
            )}
            {/* Account teams: on a teammate's desk, whose desk this is and the way back. On your own desk, Switch desk is
                at the top of Settings. */}
            {!view && me && user.actor_id !== user.id && (
              <DeskBar
                current={{ id: user.id, name: user.name, role: user.role }}
                own={{ id: me.id, name: me.name, role: "owner" }}
                teams={teams.map((t) => ({ id: t.id, name: t.name, role: t.role }))}
              />
            )}
            {/* Asked once, after the person's 5th decision, on the next page they open: a card in the page, never over the player (lib/feedback-ask). */}
            <FeedbackAsk due={askFeedback} />
            {/* The confirm-your-email banner lives on the Floor and Send pages only (VerifyBanner.tsx). */}
            <PageFrame>{children}</PageFrame>
            {!view && <LivePulse url="/api/pulse" />}
          </main>
          <PlayerBar />
          </div>
        </div>
        {/* Phones: the small player over the tabs. The player comes first in reading order. */}
        <BottomPair>
          <MiniPlayer />
          <MobileTabBar needsReview={needsReview} canSend={canSend} />
        </BottomPair>
        {/* The expanded player: one dialog for the laptop bar and the phone's mini player. */}
        <PlayerExpanded />
      </ToastProvider>
    </PlayerProvider>
    </div>
  );
}
