import { CuePoint } from "@/components/CuePoint";
import { currentUser } from "@/lib/auth";
import { canMarkPlayedOut } from "@/lib/played-out-prompt";
import { decisionLocked } from "@/lib/review";
import { ProfileLinks } from "@/components/ProfileLinks";
import { readLinks } from "@/lib/socials";
import Link from "next/link";
import type { PlayerTrack } from "@/components/Player";
import { deletesAt } from "@/lib/plans";
import { playerCover } from "@/lib/covers";
import { asPerson, q, type Collection, type EventRow, type Sender, type Track, now } from "@/lib/db";
import { ago, fmtBytes, fmtDate, fmtDay } from "@/lib/format";
import { MIX_STATUS, AI_USE, RELEASE_STATUS } from "@/lib/plans";
import { featureOn } from "@/lib/features";
import { addNote, decideRelease, deleteTrack, moveTrack, replyToSender } from "./actions/review";
import { ConfirmButton, NoteForm } from "./ClientBits";
import { DecisionRail } from "./DecisionRail";
import { PlayedOut } from "./PlayedOut";
import { StemsBox } from "./StemsBox";
import { ReportTrack } from "./ReportTrack";
import { reportTrack } from "./actions/report";
import { atLeast } from "@/lib/account-members";
import { PrepBox } from "./PrepBox";
import { parseCues } from "@/lib/cues";
import { History } from "./History";
import { PanelDetails } from "./PanelDetails";
import { commentsFor, shortlistOf, teamSize } from "@/lib/team";
import { ReviewTogether } from "./ReviewTogether";
import type { Step } from "./review/QueueState";
import { PanelCalls } from "./review/NowReviewing";
import { MoveToProjects } from "./projects/MoveToProjects";
import { listFolders } from "@/lib/library";
import { CARD, Chip, Icon } from "@/components/Kit";
import { isProjectCopy } from "@/lib/project-track-actions";

export async function ReviewPanel({
  track: t,
  sender,
  collections,
  selfHref,
  next,
  prev,
  position,
}: {
  track: Track;
  sender: Sender;
  collections: Collection[];
  selfHref: string;
  next: Step;
  prev: Step;
  /** "1 of 3": where this track sits in the list on screen. */
  position?: string | null;
}) {
  const receiverPlan = (await q.get<{ plan: string }>("SELECT plan FROM users WHERE id = ?", t.user_id))?.plan ?? "free";
  const stemsOn = await featureOn("stems", { id: t.user_id, plan: receiverPlan });
  const desk = await currentUser();
  // Independent lookups run together, so the next track opens quicker.
  const [events, senderAccount, release, stats, artFrom, team, comments, shortlist] = await Promise.all([
    q.all<EventRow & { track_title: string | null; actor_name: string | null }>(
      `SELECT e.*, t.title AS track_title, (SELECT a.name FROM users a WHERE a.id = e.actor_id AND e.actor_id <> e.user_id) AS actor_name FROM events e LEFT JOIN tracks t ON t.id = e.track_id WHERE e.sender_id = ? ORDER BY e.created_at DESC LIMIT 3`,
      sender.id,
    ),
    // Sent from someone's FloorTest account: show who they are on the platform.
    sender.account_id
      ? q.get<{ handle: string; identity_status: string }>("SELECT handle, identity_status FROM users WHERE id = ? AND suspended_at IS NULL", sender.account_id)
      : Promise.resolve(undefined),
    t.release_id
      ? q.get<{ id: string; title: string; artist: string; kind: string }>("SELECT id, title, artist, kind FROM releases WHERE id = ? AND user_id = ?", t.release_id, t.user_id)
      : Promise.resolve(undefined),
    q.get<{ sent: number; kept: number }>(
      `SELECT COUNT(*) AS sent, COUNT(CASE WHEN decision = 'kept' THEN 1 END) AS kept FROM tracks WHERE sender_id = ?`,
      sender.id,
    ).then((r) => r!),
    // Artwork the sender attached (Team plans); tracks in a folder share the cover the sender attached to the release.
    t.art_key
      ? Promise.resolve({ id: t.id, art_key: t.art_key })
      : t.release_id
        ? q.get<{ id: number; art_key: string }>("SELECT id, art_key FROM tracks WHERE release_id = ? AND user_id = ? AND art_key IS NOT NULL AND deleted_at IS NULL LIMIT 1", t.release_id, t.user_id)
        : Promise.resolve(undefined),
    // Review Together: only when the account has a team.
    teamSize(t.user_id),
    // The team's comments and shortlist read as the signed-in person under the per-person rules (B8).
    desk ? asPerson(desk.actor_id, () => commentsFor(t.id)) : Promise.resolve([]),
    desk ? asPerson(desk.actor_id, () => shortlistOf(t.id)) : Promise.resolve(undefined),
  ]);
  const releaseTracks = release
    ? await q.all<{ id: number; title: string; track_no: number | null; decision: string | null }>(
        "SELECT id, title, track_no, decision FROM tracks WHERE release_id = ? AND user_id = ? AND deleted_at IS NULL ORDER BY COALESCE(track_no, 99), created_at",
        release.id, t.user_id,
      )
    : [];
  const callout = collections.find((c) => c.id === t.collection_id);
  const player: PlayerTrack = {
    id: t.id,
    title: t.title,
    artist: t.artist,
    peaks: t.peaks ? JSON.parse(t.peaks) : null,
    duration: t.duration,
    played: !!t.played_at,
    // So the floating player's heart shows for a track started from this card.
    decision: t.decision,
    // The track's own artwork or its release's (as this card shows), else the cover of the callout it came in on.
    cover: playerCover({ id: t.id, art_key: t.art_key, collection_id: t.collection_id, callout_art_key: callout?.art_key ?? null }, artFrom),
    callout: callout?.name ?? null,
  };
  const removal = deletesAt(t);
  // A track the desk added itself (sent from its own account) can move to Projects; a sender's never can (owner, 13 Nov).
  // A copy added from Projects (board #406) has no sender: no Reply, no sender card, and it can't move to Projects again.
  const fromProjects = await isProjectCopy(t.user_id, t.id);
  const ownUpload = !fromProjects && !!desk && desk.role !== "member" && sender.account_id === t.user_id && desk.id === t.user_id;
  const projects = ownUpload ? await listFolders(desk) : [];
  const collectionName = callout?.name ?? null;

  const releaseBlock = release && (
    <details className="group/rel rounded-[11px] border border-line bg-well">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 px-2.5 py-2 text-[12px] [&::-webkit-details-marker]:hidden">
        <span className="flex min-w-0 items-center gap-2 truncate">
          <Icon name="folder" className="size-[15px] text-mute" />
          <span className="text-mute">Folder · {releaseTracks.length} tracks</span>
          <span className="truncate font-semibold text-bone">{release.title}</span>
          {release.artist && <span className="truncate text-mute"> · {release.artist}</span>}
        </span>
        <Icon name="down" className="size-4 text-mute transition-transform group-open/rel:rotate-180 motion-reduce:transition-none" />
      </summary>
      <div className="px-2.5 pb-2.5">
        <ol className="text-[13px]">
          {releaseTracks.map((r, i) => (
            <li key={r.id} className={r.id === t.id ? "font-semibold text-bone" : "text-mute"}>
              <Link href={`/dashboard/review?view=queue&s=all&t=${r.id}`} className="flex min-h-11 items-center hover:text-bone">
                <span className="mr-2 tnum">{r.track_no ?? i + 1}.</span>
                {r.title}
                {r.decision && <span className="ml-2 text-[11px]">{r.decision === "kept" ? "✓ kept" : "passed"}</span>}
              </Link>
            </li>
          ))}
        </ol>
        {releaseTracks.some((r) => !r.decision) && (
          <div className="mt-2 flex flex-wrap gap-2">
            <form action={decideRelease.bind(null, release.id, "kept")}>
              <button className="btn-ghost btn-sm">Keep all undecided</button>
            </form>
            <form action={decideRelease.bind(null, release.id, "passed")}>
              <button className="btn-ghost btn-sm">Not for me: all undecided</button>
            </form>
          </div>
        )}
      </div>
    </details>
  );

  // What the decision needs, in one line: tempo, key, length, genre, mix.
  const length = t.duration ? `${Math.floor(t.duration / 60)}:${String(Math.round(t.duration % 60)).padStart(2, "0")}` : null;
  // On the hero card: who made it and the collection it came in on, then tempo, key (only when the sender typed one), length.
  const heroSub = [t.artist, collectionName && `for ${collectionName}`].filter(Boolean).join(" · ") || null;
  const heroMeta = [t.bpm && `${Math.round(t.bpm)} BPM`, t.musical_key, length].filter(Boolean).join(" · ") || null;
  // Under the card, one line: genre, mix, who sent it and how long it has waited.
  const info = [
    t.genre,
    t.mix_status && MIX_STATUS[t.mix_status as keyof typeof MIX_STATUS],
    `sent by ${sender.name}${collectionName ? ` via ${collectionName}` : ""}`,
    t.decision ? `arrived ${ago(t.created_at)}` : `waiting ${ago(t.created_at).replace(/ ago$/, "")}`,
  ]
    .filter(Boolean)
    .join(" · ");
  // Up to two short facts, only from what this desk's own records say about the sender.
  const before = stats.sent - 1;
  const keptBefore = stats.kept - (t.decision === "kept" ? 1 : 0);
  const facts = [
    before > 0 && `${sender.name} has sent ${before} before`,
    keptBefore > 0 && `You kept ${keptBefore} of them`,
  ].filter((f): f is string => !!f);
  // The auto-delete date matters at decision time only when it's close.
  const soon = removal && removal - now() < 7 * 86_400_000 ? Math.max(0, Math.ceil((removal - now()) / 86_400_000)) : null;
  // Signals that change the decision stay visible: may it be played out, is it out already, made with AI, a duplicate, going soon.
  // Account teams: who made the call, when it wasn't the account itself (and that a member can't change it).
  const caller =
    t.decision && t.decided_by && t.decided_by !== t.user_id
      ? (await q.get<{ name: string }>("SELECT name FROM users WHERE id = ?", t.decided_by))?.name
      : t.decision && desk && desk.actor_id !== desk.id && t.decided_role === "owner"
        ? desk.name
        : null;
  // Small chips (redesign, 30 Oct): flat for facts, lime for good news, amber for what needs attention before deciding,
  // red for a likely mistake.
  const tags = (
    <div className="contents">
      {caller && (
        <Chip>
          {t.decision === "kept" ? "Kept" : "Not for me"} by {caller}
          {desk && decisionLocked(desk, t) ? " · only the owner or an A&R / Admin can change it" : ""}
        </Chip>
      )}
      {t.sets_ok ? <Chip tone="up">OK to play</Chip> : <Chip tone="warn">Evaluation only: ask before playing it out</Chip>}
      {shortlist && (
        <Chip tone="acc">
          <Icon name="star" className="size-3" /> Shortlisted
        </Chip>
      )}
      {t.release_status && <Chip>{RELEASE_STATUS[t.release_status as keyof typeof RELEASE_STATUS]}</Chip>}
      {t.ai_use && t.ai_use !== "none" && <Chip>{AI_USE[t.ai_use]}</Chip>}
      {soon !== null && <Chip tone="warn">{soon <= 1 ? "Deletes within a day" : `Deletes in ${soon} days`} unless you keep it</Chip>}
      {t.duplicate_of && (
        <Chip tone="down">
          Possible duplicate ·{" "}
          <Link href={`/dashboard/review?view=queue&s=all&t=${t.duplicate_of}`} className="underline underline-offset-2">
            Compare
          </Link>
        </Chip>
      )}
    </div>
  );

  const art = artFrom ? `/api/track-art/${artFrom.id}?v=${encodeURIComponent(artFrom.art_key)}` : null;

  const card = `${CARD} p-3.5 sm:p-4`;
  const commentCount = comments.length;
  const fileLine = [`${t.mime === "audio/wav" ? "WAV" : "MP3"} · ${fmtBytes(t.size)}`, removal ? `kept until ${fmtDay(removal)}` : null, commentCount ? `${commentCount} comment${commentCount === 1 ? "" : "s"}` : null]
    .filter(Boolean)
    .join(" · ");

  return (
    // Hero card (direction D, owner 20 Nov): the first screen is the track's place in the view, More, the card, the
    // hint and the two buttons, in a centred column. What else the decision may need (the facts line, the chips, the
    // sender's note, its folder) sits in one quiet card under it; file facts, the sender's record, the team's comments,
    // move, report and delete stay in the folded Details.
    <div className="flex flex-col gap-3">
      <section aria-labelledby={`track-h-${t.id}`} className="mx-auto w-full md:max-w-[520px]">
        <DecisionRail
          track={{ ...player, decision: t.decision }}
          senderName={sender.name}
          selfHref={selfHref}
          next={next}
          prev={prev}
          position={position}
          sub={heroSub}
          meta={heroMeta}
          art={art}
          headingId={`track-h-${t.id}`}
        >
          <PanelCalls trackId={t.id} href={selfHref} senderName={sender.name} onReply={fromProjects ? undefined : replyToSender.bind(null, sender.id, t.id)} prev={prev} next={next} />
        </DecisionRail>
      </section>

      <section aria-label="About this track" className={`${card} flex flex-col gap-3`}>
        <p className="text-[11.5px] text-mute tnum">{info}</p>
        {/* One line of facts: the chips, whether the email is checked, and what this desk did with the sender before. */}
        <div className="flex flex-wrap items-center gap-1.5">
          {tags}
          {fromProjects ? null : sender.verified_at ? (
            <Chip tone="up">
              <Icon name="check" className="size-3" /> Verified email
            </Chip>
          ) : (
            <Chip tone="warn">Unverified email</Chip>
          )}
          {!fromProjects && facts.length > 0 && (
            <Link href={`/dashboard/contacts/${sender.id}`} className="inline-flex min-h-11 items-center px-1 text-[12px] text-mute underline decoration-line-2 underline-offset-4 hover:text-bone">
              {facts.join(" · ")}
            </Link>
          )}
        </div>
        {t.message && (
          <blockquote aria-label={`${sender.name}'s note`} className="border-l-2 border-line-2 py-px pl-3 text-[13px] leading-relaxed whitespace-pre-wrap text-bone">
            {t.message}
          </blockquote>
        )}
        {releaseBlock}
      </section>

      {t.decision === "kept" && (
        <>
          {desk && canMarkPlayedOut(desk) && (
            <div className={card}>
              <PlayedOut trackId={t.id} senderName={sender.name} at={t.played_out_at} note={t.played_out_note} />
            </div>
          )}
          <PrepBox track={player} energy={t.energy} cues={parseCues(t.cues, t.duration)} />
        </>
      )}

      {stemsOn && !fromProjects && <StemsBox track={t} senderName={sender.name} />}

      <PanelDetails
        summary={
          <span className="flex min-w-0 items-center justify-between gap-3">
            <span className="text-[14px] font-semibold tracking-[-0.015em] text-bone">Details</span>
            <span className="truncate text-[12px] text-mute tnum">{fileLine}</span>
          </span>
        }
      >
        <div className="grid gap-x-8 gap-y-4 md:grid-cols-2">
          {/* Compact facts (owner, 18 Nov): one plain line each. */}
          <dl className="divide-y divide-line border-t border-line text-[12px]">
            <Fact label="Format">{`${t.mime === "audio/wav" ? "WAV" : "MP3"} · ${fmtBytes(t.size)}`}</Fact>
            <Fact label="Received">{fmtDate(t.created_at)}</Fact>
            <Fact label="Listened">{t.played_at ? fmtDate(t.played_at) : "Not yet"}</Fact>
            <Fact label="Downloaded">{t.downloaded_at ? fmtDate(t.downloaded_at) : "Not yet"}</Fact>
            <Fact label="Kept until" hint={removal ? "Then deleted unless you keep it" : undefined}>
              {removal ? fmtDay(removal) : "You delete it"}
            </Fact>
            {t.isrc && <Fact label="ISRC">{t.isrc}</Fact>}
          </dl>

          {!fromProjects && (
          <section aria-labelledby={`sender-h-${t.id}`} className="border-t border-line pt-2 text-[12px]">
            <div className="flex items-center justify-between gap-2">
              <h3 id={`sender-h-${t.id}`} className="truncate text-[13px] font-semibold text-bone">
                {sender.name}
              </h3>
              <Link href={`/dashboard/contacts/${sender.id}`} className="inline-flex min-h-11 shrink-0 items-center text-[12px] text-mute underline-offset-4 hover:text-bone hover:underline">
                Full history →
              </Link>
            </div>
            {sender.email && <p className="break-all text-mute">{sender.email}</p>}
            {readLinks(sender.links).length > 0 && (
              <div className="mt-2 flex flex-wrap items-center gap-3">
                <ProfileLinks links={readLinks(sender.links)} size={18} />
                <span title="Anyone can paste a profile link. FloorTest hasn't checked these belong to the sender.">
                  <Chip>Links not verified</Chip>
                </span>
              </div>
            )}
            {senderAccount && (
              <p className="mt-2 flex flex-wrap items-center gap-1.5">
                <Chip tone="acc">FloorTest user</Chip>
                <a href={`/${senderAccount.handle}`} target="_blank" rel="noreferrer" className="font-mono text-mute underline-offset-4 hover:text-bone hover:underline">
                  /{senderAccount.handle}
                </a>
                {senderAccount.identity_status === "verified" && <span className="inline-flex items-center gap-1 text-lime"><CuePoint size={16} /> Verified</span>}
              </p>
            )}
            <NoteForm onNote={addNote.bind(null, sender.id, t.id)} />
            <div className="mt-3 text-[13px]">
              <History events={events} currentTrackId={t.id} />
            </div>
          </section>
          )}
        </div>

        {team > 0 && (
          <div className="mt-4">
            <ReviewTogether trackId={t.id} meId={desk?.actor_id ?? t.user_id} canModerate={desk?.role === "owner" || desk?.role === "admin"} comments={comments} shortlistedBy={shortlist?.name ?? null} />
          </div>
        )}

        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line pt-3">
          <form action={moveTrack.bind(null, t.id) as unknown as (form: FormData) => Promise<void>} className="flex min-h-11 min-w-0 flex-1 sm:max-w-sm">
            <label className="sr-only" htmlFor={`move-${t.id}`}>
              Collection
            </label>
            <select
              id={`move-${t.id}`}
              name="collection"
              defaultValue={t.collection_id ?? ""}
              className="min-w-0 flex-1 rounded-l-xl border border-line bg-well px-2.5 text-[13px] text-bone max-sm:text-base"
            >
              {t.collection_id == null && <option value="">Unsorted</option>}
              {collections.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <button className="inline-flex items-center gap-1.5 rounded-r-xl border border-l-0 border-line bg-well px-3 text-[13px] font-semibold text-bone hover:border-line-2">
              <Icon name="folder" className="size-4" />
              Move
            </button>
          </form>
          {ownUpload && <MoveToProjects trackId={t.id} title={t.title} folders={projects.map((f) => ({ id: f.id, name: f.name }))} after={next?.href ?? "/dashboard/projects"} />}
        </div>
        <div className="mt-1.5 flex flex-wrap items-start justify-between gap-x-2">
          <ReportTrack action={reportTrack.bind(null, t.id)} senderName={sender.name} canBlock={!fromProjects && !!desk && atLeast(desk.role, "admin") && !sender.blocked_at} />
          {desk?.role !== "member" && (
            <ConfirmButton
              action={deleteTrack.bind(null, t.id, next?.href ?? "/dashboard/review")}
              message="Delete this file now? It's removed for good and its slot comes back. The sender's history stays on this desk."
              confirmLabel="Delete file"
              more="delete"
              className="btn btn-sm text-danger hover:bg-danger/10"
            >
              Delete
            </ConfirmButton>
          )}
        </div>
      </PanelDetails>
    </div>
  );
}

/** One fact in Details: label on the left, value on the right, an optional quiet line under the value. */
function Fact({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1.5">
      <dt className="shrink-0 text-mute">{label}</dt>
      <dd className="min-w-0 text-right">
        <span className="block truncate font-semibold text-bone tnum">{children}</span>
        {hint && <span className="block text-[11px] text-mute">{hint}</span>}
      </dd>
    </div>
  );
}
