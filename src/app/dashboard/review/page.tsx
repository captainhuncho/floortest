import { pickStatus, TRACK_STATUSES, type TrackStatus } from "@/lib/statuses";
import { trackUse } from "@/lib/usage";
import { cookies } from "next/headers";
import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { collectionsFor } from "@/lib/desk";
import { asPerson, q, likeContains, type Sender, type Track } from "@/lib/db";
import { APP_URL } from "@/lib/mail";
import { senderEmailSql } from "@/lib/sender-email";
import { ReviewPanel } from "../ReviewPanel";
import { LIST_COLUMNS, type ListTrack } from "../rows";
import { COVER_COLUMNS, playerCover, type CoverSource } from "@/lib/covers";
import { toPlayer } from "@/lib/player-track";
import { SubmissionsList } from "../list/SubmissionsList";
import type { Row } from "../TrackList";
import { UpNext } from "./UpNext";
import { DesktopList } from "./DesktopList";
import Loading from "./loading";
import { ViewToggle } from "../ViewToggle";
import { FilterMenu } from "../list/FilterMenu";
import { StatusTabs } from "./StatusTabs";
import { QueueState, ShownPanel } from "./QueueState";
import { QueueToasts, UndoLast } from "./HeroCard";
import { VIEW_COOKIE } from "../view-cookie";
import { CARD, Icon, SectionHead } from "@/components/Kit";

export const metadata = { title: "Review Queue — FloorTest" };

/** The list query's LIMIT below (kept as a literal there: tests/list-columns.test.ts finds the query by it). The playlist says so when a view is cut off. */
const LIST_LIMIT = 500;

const STATUSES = TRACK_STATUSES;
type StatusKey = TrackStatus;

type Search = { c?: string; s?: string; t?: string; q?: string; welcome?: string; view?: string; /** "1": the full review of one track, kept in the Queue on desktop too (the List row's "Open full review"). */ full?: string; type?: string; sender?: string; genre?: string; bpm?: string; verified?: string };

/** What the review panel reads of the open track: every column but the receipt token (plain or sealed). */
const PANEL_TRACK_COLUMNS = ["id", "user_id", "collection_id", "sender_id", "title", "artist", "message", "file_key", "original_name", "mime",
  "size", "duration", "bpm", "peaks", "played_at", "played_out_at", "played_out_note", "duplicate_of", "nudged_at", "downloaded_at", "decision",
  "decided_at", "decided_by", "decided_role", "release_status", "ai_use", "mix_status", "genre", "replied_at", "receiver_notified_at", "deleted_at",
  "set_cleared_at", "created_at", "stems_requested_at", "stems_sent", "share_ok", "energy", "cues", "share_terms", "release_id", "track_no",
  "musical_key", "isrc", "sets_ok", "art_key"].map((c) => `t.${c}`).join(", ");
/** The sender's named fields, as one object, with the email as this person reads it. */
const panelSender = (email: string) => `json_build_object('id', s.id, 'user_id', s.user_id, 'email', CASE WHEN t.project_track_id IS NOT NULL THEN '' ELSE ${email} END, 'name', CASE WHEN t.project_track_id IS NOT NULL THEN 'From your projects' ELSE s.name END, 'created_at', s.created_at, 'verified_at', s.verified_at, 'blocked_at', s.blocked_at, 'account_id', s.account_id, 'links', s.links)`;

export default async function Submissions({ searchParams }: { searchParams: Promise<Search> }) {
  const user = await requireUser();
  const sp = await searchParams;
  const jar = await cookies();
  const saved = jar.get(VIEW_COOKIE)?.value;
  // Queue is the default; the List view sticks once someone picks it (remembered in a cookie).
  const view = sp.view === "list" || sp.view === "queue" ? sp.view : saved === "list" ? "list" : "queue";
  await trackUse(user.id, view === "list" ? "review_list" : "review_queue");
  if (view === "list") return <SubmissionsList user={user} sp={sp} />;
  const status: StatusKey = pickStatus(sp.s);
  const collections = await collectionsFor(user.id);
  const collection = sp.c ? collections.find((c) => String(c.id) === sp.c) : undefined;
  const search = (sp.q || "").trim().slice(0, 100);

  // Shared filters (collection + search); status is applied per tab so every tab can show a count.
  const base = ["t.user_id = ?", "t.deleted_at IS NULL"];
  const args: (string | number)[] = [user.id];
  if (collection) {
    base.push("t.collection_id = ?");
    args.push(collection.id);
  }
  const email = senderEmailSql(user.role);
  if (search) {
    base.push(`(t.title ILIKE ? OR t.artist ILIKE ? OR s.name ILIKE ? OR ${email} ILIKE ? OR t.genre ILIKE ?)`);
    args.push(...Array(5).fill(likeContains(search)));
  }
  const from = "FROM tracks t JOIN senders s ON s.id = t.sender_id AND s.user_id = t.user_id LEFT JOIN collections c ON c.id = t.collection_id AND c.user_id = t.user_id LEFT JOIN releases r ON r.id = t.release_id AND r.user_id = t.user_id";
  const cond = STATUSES.find(([k]) => k === status)![2];
  // Needs review plays oldest-first like a queue; decided views show the latest decisions first.
  const order = status === "review" ? "t.created_at ASC" : status === "all" ? "t.created_at DESC" : "t.decided_at DESC";
  // Every track, sender, collection and folder read here runs under the per-person rules (B8) as well as the desk filter.
  const asMe = <T,>(fn: () => Promise<T>) => asPerson(user.actor_id, fn);
  // The open track (when the address names one) with its sender, scoped to this account.
  const selectedWithSender = (id: number) =>
    Number.isSafeInteger(id)
      ? asMe(() =>
          q.get<Track & { s: Sender }>(
            `SELECT ${PANEL_TRACK_COLUMNS}, ${panelSender(email)} AS s FROM tracks t JOIN senders s ON s.id = t.sender_id AND s.user_id = t.user_id WHERE t.id = ? AND t.user_id = ? AND t.deleted_at IS NULL`,
            id,
            user.id,
          ),
        )
      : Promise.resolve(undefined);
  // Counts for every tab, the list, and the requested track load at the same time.
  const [counts, tracks, requested] = await Promise.all([
    asMe(() =>
      q.get<Record<StatusKey, number>>(
        `SELECT ${STATUSES.map(([k, , c]) => `COUNT(*) FILTER (WHERE ${c}) AS "${k}"`).join(", ")} ${from} WHERE ${base.join(" AND ")}`,
        ...args,
      ),
    ).then((r) => r!),
    asMe(() =>
      q.all<ListTrack & Omit<CoverSource, "id"> & { sender_name: string; collection_name: string | null; release_title: string | null }>(
        `SELECT ${LIST_COLUMNS}, ${COVER_COLUMNS}, CASE WHEN t.project_track_id IS NOT NULL THEN 'From your projects' ELSE s.name END AS sender_name, c.name AS collection_name, r.title AS release_title ${from}
         WHERE ${base.join(" AND ")} AND ${cond} ORDER BY ${order} LIMIT 500`,
        ...args,
      ),
    ),
    sp.t ? selectedWithSender(Number(sp.t)) : Promise.resolve(undefined),
  ]);

  // A folder's tracks sit together under its first track, in track order.
  const firstAt = new Map<string, number>();
  tracks.forEach((t, i) => t.release_id && !firstAt.has(t.release_id) && firstAt.set(t.release_id, i));
  const ordered = tracks
    .map((t, i) => ({ t, at: t.release_id ? firstAt.get(t.release_id)! : i }))
    .sort((a, b) => a.at - b.at || (a.t.track_no ?? 0) - (b.t.track_no ?? 0))
    .map((x) => x.t);
  const rows: Row[] = ordered.map((t) => ({
    id: t.id,
    title: t.title,
    artist: t.artist,
    sender: t.sender_name,
    collection: collection ? null : t.collection_name,
    genre: t.genre,
    duration: t.duration,
    bpm: t.bpm,
    peaks: t.peaks ? JSON.parse(t.peaks) : null,
    played: !!t.played_at,
    downloaded: !!t.downloaded_at,
    decision: t.decision,
    hasMessage: !!t.message,
    cover: playerCover(t),
    createdAt: t.created_at,
    release: t.release_id ? { id: t.release_id, title: t.release_title ?? "Folder", count: tracks.filter((x) => x.release_id === t.release_id).length } : null,
  }));

  const full = sp.full === "1";
  const href = (patch: Partial<Search>) => {
    const merged: Search = { view: sp.view === "queue" ? "queue" : undefined, c: sp.c, s: status === "review" ? undefined : status, q: search || undefined, t: sp.t, full: full ? "1" : undefined, ...patch };
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(merged)) if (v) p.set(k, v);
    const s = p.toString();
    return `/dashboard/review${s ? `?${s}` : ""}`;
  };

  // The review panel always has something: the requested track, else the first in the list.
  const picked = requested ?? (!sp.t && rows[0] ? await selectedWithSender(rows[0].id) : undefined);
  const { s: pickedSender, ...pickedTrack } = picked ?? ({} as Partial<Track & { s: Sender }>);
  const selected = picked ? (pickedTrack as Track) : undefined;
  const sender = picked ? (typeof pickedSender === "string" ? (JSON.parse(pickedSender) as Sender) : pickedSender) : undefined;
  const idx = selected ? rows.findIndex((r) => r.id === selected.id) : -1;
  const nextRow = idx >= 0 ? rows[idx + 1] : rows.find((r) => r.id !== selected?.id);
  const prevRow = idx > 0 ? rows[idx - 1] : undefined;
  const totalActive = collections.reduce((n, c) => n + c.count, 0);

  // Desktop shows the List only (see DesktopList): the same collection, status, search and open track, in the List.
  // An empty desk stays here at every width: there is no queue to park, and this page has the first steps.
  const listParams = new URLSearchParams({ view: "list" });
  for (const [k, v] of Object.entries({ c: sp.c, s: sp.s && sp.s !== "all" ? status : undefined, q: search || undefined, t: sp.t })) if (v) listParams.set(k, v);
  // The one way into the Queue on desktop (owner, 25 Nov, option 1): a List row's "Open full review" asks for it by name.
  const desktopList = !full && (totalActive > 0 || !!search);

  const tabLabel = STATUSES.find(([k]) => k === status)![1];
  // Says how the list is sorted, matching the query's ORDER BY above.
  const orderWords = status === "review" ? "Oldest first" : status === "all" ? "Newest first" : "Latest decisions first";

  // The open track's hero block leads the page when there is one; with nothing to decide, "Queue is clear" takes its place.
  const hero = !!(selected && sender);
  const clear = !hero && status === "review" && rows.length === 0 && !search && totalActive > 0;
  // The page's heading: the first thing in the page. Under a hero block it is read out but not drawn (the menu and
  // the top bar already say Review Queue), and the same words lower down are a plain line.
  const Title = hero || clear ? "p" : "h1";
  // The head, tabs, collection filter and search: above the list, so under the hero block when there is one.
  const head = (
    <section className="flex min-w-0 flex-col gap-3" aria-labelledby="submissions-h">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11.5px] text-mute">
            {counts.review
              ? `${counts.review} waiting${status === "review" ? " · oldest first" : ""}`
              : "You're all caught up"}
            {collection ? ` · ${collection.name}` : ""}
          </p>
          <Title id="submissions-h" className="text-[22px] font-semibold leading-tight tracking-[-0.025em] text-bone">
            Review Queue
          </Title>
        </div>
        <ViewToggle view="queue" />
      </header>

      <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between lg:gap-4">
        <StatusTabs
          active={status}
          tabs={STATUSES.map(([k, label]) => ({ key: k, label, count: counts[k], href: href({ s: k === "review" ? undefined : k, t: undefined }) }))}
        />
        <div className="flex min-w-0 items-center gap-2 lg:max-w-[520px] lg:flex-1">
          {collections.length > 1 && (
            <FilterMenu
              label="Collection"
              icon
              options={[
                { label: "All collections", href: href({ c: undefined, t: undefined }), active: !collection },
                ...collections.map((c) => ({
                  label: c.needs_review > 0 ? `${c.name} · ${c.needs_review} new` : c.name,
                  href: href({ c: String(c.id), t: undefined }),
                  active: c.id === collection?.id,
                })),
              ]}
            />
          )}
          <form action="/dashboard/review" className="relative min-w-0 flex-1" role="search">
            {sp.c && <input type="hidden" name="c" value={sp.c} />}
            {status !== "review" && <input type="hidden" name="s" value={status} />}
            <label htmlFor="q" className="sr-only">
              Search tracks
            </label>
            <span className="pointer-events-none absolute inset-y-0 left-3 grid place-items-center text-mute">
              <Icon name="search" className="size-4" />
            </span>
            <input
              id="q"
              name="q"
              defaultValue={search}
              placeholder="Search title, artist or sender"
              className="input min-h-11 rounded-xl! bg-well! pl-9 max-sm:text-base sm:text-[13px]"
            />
          </form>
        </div>
      </div>
    </section>
  );

  return (
    // Queue, direction D (owner, 20 Nov): the open track's hero block first (place in the view, More, the card, the
    // hint, Keep and Not for me), then the head, tabs and filters, then the playlist (Up next). One order at every
    // width. QueueState shows a tapped or next track at once, before the server's page arrives.
    <QueueState servedId={selected?.id ?? null} status={status}>
      {desktopList && (
        <>
          <DesktopList href={`/dashboard/review?${listParams}`} />
          {/* A wide window sees the loading shape for the moment before the List arrives, never the Queue. */}
          <div className="hidden lg:block">
            <Loading />
          </div>
        </>
      )}
      <div className={`page-gutter py-4 sm:py-6 ${desktopList ? "lg:hidden" : ""}`}>
        <div className="mx-auto flex w-full min-w-0 max-w-3xl flex-col gap-3.5 xl:max-w-[1360px]">
          {full && (
            <Link href={`/dashboard/review?${listParams}`} className="hidden min-h-11 items-center self-start text-[13px] text-mute underline underline-offset-4 hover:text-bone lg:inline-flex">
              ← Back to the List
            </Link>
          )}
          {(hero || clear) && <h1 className="sr-only">Review Queue</h1>}
          {!hero && !clear && head}
          <div className="grid min-w-0 gap-4">
            {selected && sender && (
              <aside id="review-card" aria-label="Review" className="min-w-0">
                <ShownPanel servedId={selected.id}>
                  <ReviewPanel
                    key={selected.id}
                    track={selected}
                    sender={sender}
                    collections={collections}
                    selfHref={href({ t: String(selected.id) })}
                    next={nextRow ? { href: href({ t: String(nextRow.id) }), track: toPlayer(nextRow) } : null}
                    prev={prevRow ? { href: href({ t: String(prevRow.id) }), track: toPlayer(prevRow) } : null}
                    position={idx >= 0 && rows.length > 1 ? `${idx + 1} of ${rows.length}` : null}
                  />
                </ShownPanel>
              </aside>
            )}
            {clear && (
              <section aria-labelledby="queue-clear-h" className="mx-auto flex w-full min-w-0 flex-col gap-3 md:max-w-[520px]">
                <div className="queue-hero-card flex flex-col justify-end gap-1.5 rounded-2xl border-2 border-line bg-card p-5">
                  <h2 id="queue-clear-h" className="text-[30px] font-semibold leading-[1.1] tracking-[-0.025em] text-bone md:text-[32px]">
                    Queue is clear
                  </h2>
                  <p className="text-[16px] leading-snug text-mute">
                    {collection ? `Nothing is waiting in ${collection.name}.` : "New ones show up here as they arrive."}
                  </p>
                </div>
                <QueueToasts />
                <div className={`grid gap-3 ${counts.kept > 0 ? "grid-cols-2" : ""}`}>
                  <UndoLast />
                  {counts.kept > 0 && (
                    <Link href="/dashboard/prepare" className="inline-flex min-h-12 items-center justify-center rounded-lg bg-lime px-3 text-[15px] font-semibold text-ink hover:bg-[#e2ff7a]">
                      Go to Prepare
                    </Link>
                  )}
                </div>
              </section>
            )}
            {(hero || clear) && head}
            {/* Fades while a tab change loads (see StatusTabs and globals.css). */}
            <section aria-label="Tracks in this view" className="review-list min-w-0">
              {totalActive === 0 && !search ? (
                <EmptyDesk link={`${APP_URL}/${user.handle}`} welcome={!!sp.welcome} />
              ) : clear ? null : rows.length === 0 ? (
                <div className={`${CARD} px-4 py-14 text-center`}>
                  <p className="text-[13px] font-semibold text-bone">
                    {search ? `Nothing matches “${search}”.` : status === "review" ? "Nothing waiting. You're all caught up." : "Nothing here yet."}
                  </p>
                  {status === "review" && counts.kept > 0 && (
                    <Link href={href({ s: "kept", t: undefined })} className="mt-3 inline-flex min-h-11 items-center text-[13px] text-bone underline underline-offset-4">
                      Prepare your {counts.kept} kept track{counts.kept === 1 ? "" : "s"} for a set →
                    </Link>
                  )}
                </div>
              ) : (
                <div className={`${CARD} p-3 pt-2`}>
                  <div className="px-0.5 pt-1 pb-2">
                    <SectionHead title={tabLabel} aside={orderWords} />
                  </div>
                  <UpNext
                    rows={rows}
                    showStatus={status === "all"}
                    selectedId={selected?.id ?? null}
                    hrefFor={Object.fromEntries(rows.map((r) => [r.id, href({ t: String(r.id) })]))}
                  />
                  {tracks.length >= LIST_LIMIT && (
                    <p className="mt-2 px-0.5 text-[11.5px] text-mute">Showing the first {LIST_LIMIT} tracks. Sorting works within these.</p>
                  )}
                  <p className="mt-2.5 flex items-start gap-1.5 border-t border-dashed border-line px-0.5 pt-2.5 text-[11.5px] text-mute">
                    <Icon name="lock" className="mt-px size-3" />
                    Decisions stay private. Senders see Listened, Downloaded, Played out and your replies.
                  </p>
                </div>
              )}
            </section>
          </div>
        </div>
      </div>
    </QueueState>
  );
}

function EmptyDesk({ link, welcome }: { link: string; welcome: boolean }) {
  const steps = ["Press play", "Keep, Not for me, or reply. The next track comes up automatically", "Prepare your kept tracks for a set"];
  return (
    <div className={`${CARD} p-4 sm:p-6`}>
      <p className="text-[11.5px] font-semibold text-lime">{welcome ? "Your desk is ready" : "No tracks yet"}</p>
      <h2 className="mt-1.5 text-[18px] font-semibold leading-snug tracking-[-0.02em] text-bone">Share your link in your next callout.</h2>
      <p className="mt-1.5 max-w-lg text-[13px] text-mute">
        Senders pick a WAV or MP3, confirm their email and send. No account needed. New tracks land here, ready to play.
      </p>
      <p className="mt-4 w-fit max-w-full break-all rounded-[11px] border border-line bg-well px-3 py-2.5 font-mono text-[12.5px] text-bone">{link}</p>
      <ol className="mt-5 grid gap-2 sm:grid-cols-3">
        {steps.map((step, i) => (
          <li key={step} className="flex gap-2 rounded-[11px] border border-line bg-well p-3 text-[13px] text-bone">
            <span className="font-semibold text-lime tnum">{i + 1}</span> {step}
          </li>
        ))}
      </ol>
    </div>
  );
}
