import { APP_URL } from "@/lib/mail";
import { COOKIE_SETTINGS_HASH } from "@/lib/consent";
import { coverUrl } from "@/lib/cover-url";
import { requireUser } from "@/lib/auth";
import { ROLE_LABEL, teamOf, teamsFor, teamsOn } from "@/lib/account-members";
import { capacity, isPaused } from "@/lib/desk";
import { fmtDay } from "@/lib/format";
import { canMarkPlayedOut, playedOutPicks } from "@/lib/played-out-prompt";
import { settingsRows } from "@/lib/settings-menu";
import { switchOn } from "@/lib/switches";
import { currentTheme } from "@/lib/theme";
import { CuePoint } from "@/components/CuePoint";
import { initials } from "@/components/Kit";
import Link from "next/link";
import { ThemeSwitch } from "../../account/ThemeSwitch";
import { DESK_CARD } from "../../DeskLook";
import { FeedbackRow, ShortcutsRow } from "./HelpRows";
import { teamDesk } from "../../linkWords";
import { PauseRow } from "./PauseRow";
import { PlanRow, SwitchDeskRow } from "./PlanRow";
import { SettingsMenu } from "./SettingsMenu";
import { Chevron, Group, ROW, ROW_PRESS, Row, RowText } from "./rows";

export const metadata = { title: "Settings — FloorTest" };

/**
 * Settings (new design, 19 Dec): you, Switch desk, then Your desk, Theme, Help, Legal and Account, in one column, or
 * two on laptops. What each role sees is decided in lib/settings-menu; the pages and actions behind the rows keep their
 * own server checks. The page's title sits in the top row (TopBar). Contacts, Analytics, Activity and How it works are
 * rows on the Floor.
 */
export default async function Settings() {
  const user = await requireUser();
  const tz = user.tz || "UTC";
  const own = user.role === "owner";
  const [theme, cap, teams, myTeams, referrals, picks] = await Promise.all([
    currentTheme(),
    capacity(user),
    teamsOn(user.id),
    teamsFor(user.actor_id),
    own ? switchOn("referrals", user) : Promise.resolve(false),
    canMarkPlayedOut(user) ? playedOutPicks(user) : Promise.resolve(null),
  ]);
  const show = settingsRows({ role: user.role, teams, desks: 1 + myTeams.length, referrals, playedOut: !!picks });
  const team = show.team ? await teamOf(user.id) : null;

  const paused = isPaused(user);
  const until = user.pause_until ? new Date(user.pause_until).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: tz }) : null;
  const photo = show.editProfile ? coverUrl(user.handle, user.cover_key) : null;
  const name = show.editProfile ? user.name : user.actor_name;
  const you = (
    <>
      {photo ? (
        // eslint-disable-next-line @next/next/no-img-element -- our own signed redirect, shown at 52px; next/image adds nothing here
        <img src={photo} alt="" width={52} height={52} className="size-[52px] shrink-0 rounded-full bg-ink-4 object-cover" />
      ) : (
        <span aria-hidden className="grid size-[52px] shrink-0 place-items-center rounded-full bg-ink-4 text-[18px] font-bold">
          {initials(name)}
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5">
          <span className="min-w-0 break-words font-semibold">{name}</span>
          {own && user.identity_status === "verified" && <CuePoint size={16} label="Verified by FloorTest: this account controls the linked profile" />}
        </span>
        <span className="block text-[14px] text-mute">{show.editProfile ? "Edit profile" : "Your own login settings are on your own desk"}</span>
      </span>
    </>
  );

  return (
    <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2 lg:gap-5">
      <div className="flex min-w-0 flex-col gap-4">
        <section aria-label="You" className={DESK_CARD}>
          {show.editProfile ? (
            <Link href="/dashboard/settings/profile" className={ROW_PRESS}>
              {you}
              <Chevron />
            </Link>
          ) : (
            <div className={ROW}>{you}</div>
          )}
          {show.editProfile && <Row href={`/${user.handle}`} icon="link" title="See your public page" sub={<span className="wrap-anywhere">{APP_URL.replace(/^https?:\/\//, "")}/{user.handle}</span>} external />}
        </section>
        {show.switchDesk && (
          <div className={DESK_CARD}>
            <SwitchDeskRow
              desks={[
                { id: null, name: user.actor_name, role: ROLE_LABEL.owner, current: own },
                ...myTeams.map((t) => ({ id: t.id, name: t.name, role: ROLE_LABEL[t.role], current: t.id === user.id })),
              ]}
            />
          </div>
        )}
        {(show.receiving || show.teamView) && (
          <Group id="desk-h" label={show.receiving ? "Your desk" : "The desk"}>
            {show.notifications && <Row href="/dashboard/settings/notifications" icon="bell" title="Notifications" sub="In the app and by email" />}
            {show.receiving && <Row href="/dashboard/settings/receiving" icon="tray" title="Receiving" sub="Blocked senders and desk rules" />}
            {team && <Row href="/dashboard/settings/team" icon="people" title="Team" sub={`${team.used - team.invites.length} of ${team.seats} seats`} />}
            {show.teamView && <Row href="/dashboard/settings/team" icon="people" title="Team" sub="Who is on this desk" />}
            {show.playedOut && <Row href="/dashboard/played-out" icon="check" title="Played out" sub="Tell senders what you played" />}
            {show.pause && <PauseRow pause={{ on: paused, until, untilTs: user.pause_until, message: user.pause_message }} desk={teamDesk(user)} address={`${APP_URL.replace(/^https?:\/\//, "")}/${user.handle}`} />}
            {show.plan && <PlanRow used={cap.used} limit={cap.limit} since={fmtDay(user.created_at, tz)} />}
            {show.receiving && <Row href="/dashboard/emails" icon="mail" title="Emails to senders" sub="What FloorTest told senders for you" />}
            {show.inviteDj && <Row href="/dashboard/referrals" icon="share" title="Invite a DJ" />}
          </Group>
        )}
        <div className={DESK_CARD}>
          <div className={`${ROW} flex-wrap`}>
            {/* Never narrower than its word: on the smallest phones the choices go under it. */}
            <span className="flex min-w-fit flex-1 items-center gap-3.5">
              <RowText icon="moon" title="Theme" />
            </span>
            <ThemeSwitch current={theme} />
          </div>
        </div>
      </div>

      <div className="flex min-w-0 flex-col gap-4">
        <Group id="help-h" label="Help">
          <Row href="/contact" icon="mail" title="Contact us" external />
          <FeedbackRow />
          <ShortcutsRow />
          <Row href="/trust" icon="shield" title="Trust & security" external />
        </Group>
        <Group id="legal-h" label="Legal">
          <Row href="/terms" icon="note" title="Terms" external />
          <Row href="/privacy" icon="shield" title="Privacy Policy" external />
          {/* ConsentBanner listens for this address and asks again. */}
          <a href={COOKIE_SETTINGS_HASH} className={ROW_PRESS}>
            <RowText icon="info" title="Cookie settings" />
            <Chevron />
          </a>
          <Row href="/contact?topic=data" icon="dl" title="Ask for a copy of your data" external />
        </Group>
        <Group id="account-h" label="Account">
          {show.security && <Row href="/dashboard/settings/security" icon="lock" title="Sign-in and security" sub="Email, password and devices" />}
          <SettingsMenu everywhere={show.signOutAllMyDevices} canDelete={show.deleteAccount} twoFactor={own && !!user.totp_enabled_at} />
        </Group>
        <p className="px-1 text-[13px] text-mute">Signing out ends the session in this browser. Your tracks, sends and receipts stay on FloorTest.</p>
      </div>
    </div>
  );
}
