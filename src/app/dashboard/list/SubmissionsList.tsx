import Link from "next/link";
import { canMarkPlayedOut } from "@/lib/played-out-prompt";
import { collectionsFor } from "@/lib/desk";
import { senderEmailSql } from "@/lib/sender-email";
import { COVER_COLUMNS, playerCover, type CoverSource } from "@/lib/covers";
import { parseCues } from "@/lib/cues";
import { viewingAs } from "@/lib/auth";
import { asPerson, likeContains, now, q, type Track, type User } from "@/lib/db";
import { featureOn } from "@/lib/features";
import { STALE_DAYS } from "@/lib/floor-week";
import { fmtBytes, fmtDay, fmtTime } from "@/lib/format";
import { AI_USE, deletesAt, MIX_STATUS, RELEASE_STATUS } from "@/lib/plans";
import { APP_URL } from "@/lib/mail";
import { TRACK_STATUSES } from "@/lib/statuses";
import { shortlistMarks, teamSize } from "@/lib/team";
import { trackCount } from "../collections/FolderRow";
import { DESK_COLUMN, DESK_PRIMARY } from "../DeskLook";
import { teamDesk, theLink } from "../linkWords";
import { QueueFilters, type FilterField } from "../review/QueueFilters";
import { narrowedBy, queueHref, queueParams } from "../review/queueAddress";
import type { QueueRow } from "../review/queueRow";
import { DecidedLinks, ShareLink } from "../review/QueueCard";
import { QueueTable } from "../review/QueueTable";
import { QueueTools } from "../review/QueueTools";
import { LIST_COLUMNS, QUEUE_SENDER, QUEUE_SENDERS, QUEUE_VERIFIED, queueSearch, senderLinksShown, senderShown, type ListTrack } from "../rows";
import { ViewToggle } from "../ViewToggle";

type Search = { c?: string; s?: string; t?: string; q?: string; type?: string; sender?: string; genre?: string; bpm?: string; verified?: string; old?: string };

const DAY_MS = 86_400_000;

// DJ-friendly tempo bands. Tracks without a detected BPM only show under "Any tempo".
const BPM = [
  ["lt110", "Under 110", 0, 110],
  ["110-120", "110–120", 110, 120],
  ["120-125", "120–125", 120, 125],
  ["125-130", "125–130", 125, 130],
  ["130-140", "130–140", 130, 140],
  ["140+", "140 and up", 140, 999],
] as const;

/** Needs review first, then what was decided, then everything. */
const STATUS = (["review", "kept", "passed", "all"] as const).map((k) => TRACK_STATUSES.find(([key]) => key === k)!);
/** Needs review is heard oldest first, as a queue; the decided tabs start with the latest decision. */
const ORDER = { review: "t.created_at ASC", kept: "t.decided_at DESC", passed: "t.decided_at DESC", all: "t.created_at DESC" } as const;


/** What the Queue adds to the list's columns: the rest of what its sender filled in, and what the decision needs. */
const INFO_COLUMNS =
  "t.ai_use, t.musical_key, t.isrc, t.original_name, t.mime, t.size, t.sets_ok, t.played_out_at, t.decided_at, t.decided_by, t.stems_requested_at, r.title AS release_title, s.links AS sender_links";
type Info = Pick<Track, "ai_use" | "musical_key" | "isrc" | "original_name" | "mime" | "size" | "sets_ok" | "played_out_at" | "decided_at" | "decided_by" | "stems_requested_at"> & {
  release_title: string | null;
  sender_links: string | null;
};
/** The joins every read here makes, each held to this desk. */
const FROM = `FROM tracks t JOIN senders s ON s.id = t.sender_id AND s.user_id = t.user_id LEFT JOIN collections c ON c.id = t.collection_id AND c.user_id = t.user_id
       LEFT JOIN releases r ON r.id = t.release_id AND r.user_id = t.user_id`;

/** The Review Queue as a list: the tabs, search and Filters, and one row a track (review/QueueTable.tsx). */
export async function SubmissionsList({ user, sp, card = false }: { user: User; sp: Search; /** Below 1024px, one track at a time on a card. */ card?: boolean }) {
  const status = STATUS.find(([k]) => k === sp.s) ?? STATUS[0];
  const collections = await collectionsFor(user.id);
  const collection = sp.c ? collections.find((c) => String(c.id) === sp.c) : undefined;
  const type = sp.type && sp.type in RELEASE_STATUS ? sp.type : undefined;
  const senderId = sp.sender ? Number(sp.sender) : undefined;
  const genre = sp.genre ? sp.genre.slice(0, 40) : undefined;
  const search = (sp.q || "").trim().slice(0, 100);
  const bpm = BPM.find(([k]) => k === sp.bpm);
  const verifiedOnly = sp.verified === "1";
  // From the Floor's "waiting over a week": only means something for tracks still waiting.
  const stale = sp.old === "1" && status[0] === "review";

  // Everything but the tab, so each tab can show its own count.
  const where = ["t.user_id = ?", "t.deleted_at IS NULL"];
  const args: (string | number)[] = [user.id];
  if (collection) {
    where.push("t.collection_id = ?");
    args.push(collection.id);
  }
  if (type) {
    where.push("t.release_status = ?");
    args.push(type);
  }
  if (senderId) {
    where.push(QUEUE_SENDER);
    args.push(senderId);
  }
  if (genre) {
    where.push("t.genre = ?");
    args.push(genre);
  }
  if (bpm) {
    where.push("t.bpm >= ? AND t.bpm < ?");
    args.push(bpm[2], bpm[3]);
  }
  if (stale) {
    where.push("t.created_at < ?");
    args.push(now() - STALE_DAYS * DAY_MS);
  }
  if (verifiedOnly) where.push(QUEUE_VERIFIED);
  if (search) {
    where.push(queueSearch(user));
    args.push(...Array(5).fill(likeContains(search)));
  }

  // The list, sender and genre reads run under the per-person rules (B8) as well as the desk filter.
  const asMe = <T,>(fn: () => Promise<T>) => asPerson(user.actor_id, fn);
  const email = senderEmailSql(user.role);
  const tracks = (await asMe(() => q.all<ListTrack & Omit<CoverSource, "id"> & { sender_name: string; sender_email: string; sender_verified: number | null; collection_name: string | null; project_track_id: number | null } & Info>(`SELECT ${LIST_COLUMNS}, ${COVER_COLUMNS}, CASE WHEN t.project_track_id IS NOT NULL THEN 'From your projects' ELSE s.name END AS sender_name, CASE WHEN t.project_track_id IS NOT NULL THEN '' ELSE ${email} END AS sender_email, s.verified_at AS sender_verified, c.name AS collection_name, t.project_track_id, ${INFO_COLUMNS}
       ${FROM}
       WHERE ${where.join(" AND ")} AND ${status[2]} ORDER BY ${ORDER[status[0] as keyof typeof ORDER]} LIMIT 500`, ...args)));

  // A link to one track (the address names it with t) opens it here on desktop, where the Queue is parked. When the
  // filters or the 500 limit leave it out, it is read by itself, for this desk only, and leads the list.
  const openId = sp.t && Number.isSafeInteger(Number(sp.t)) ? Number(sp.t) : null;
  if (openId && !tracks.some((t) => t.id === openId)) {
    const one = await asMe(() => q.get<(typeof tracks)[number]>(`SELECT ${LIST_COLUMNS}, ${COVER_COLUMNS}, CASE WHEN t.project_track_id IS NOT NULL THEN 'From your projects' ELSE s.name END AS sender_name, CASE WHEN t.project_track_id IS NOT NULL THEN '' ELSE ${email} END AS sender_email, s.verified_at AS sender_verified, c.name AS collection_name, t.project_track_id, ${INFO_COLUMNS}
       ${FROM}
       WHERE t.id = ? AND t.user_id = ? AND t.deleted_at IS NULL`, openId, user.id));
    if (one) tracks.unshift(one);
  }

  const senders = await asMe(() => q.all<{ id: number; name: string }>(QUEUE_SENDERS, user.id));
  const hasTracks = !!(await asMe(() => q.get("SELECT 1 AS yes FROM tracks WHERE user_id = ? AND deleted_at IS NULL LIMIT 1", user.id)));
  const genres = (await asMe(() => q.all<{ genre: string; n: number }>(`SELECT genre, COUNT(*) AS n FROM tracks WHERE user_id = ? AND deleted_at IS NULL AND genre != ''
       GROUP BY genre ORDER BY n DESC, lower(genre)`, user.id)));

  const counts = (await asMe(() =>
    q.get<Record<string, number>>(`SELECT ${STATUS.map(([k, , cond]) => `COUNT(*) FILTER (WHERE ${cond}) AS "${k}"`).join(", ")} ${FROM} WHERE ${where.join(" AND ")}`, ...args),
  ))!;
  const team = await teamSize(user.id);
  const shortlisted = team ? await asMe(() => shortlistMarks(tracks.map((t) => t.id))) : null;
  const stems = await featureOn("stems", { id: user.id, plan: user.plan });

  const daysLeft = (t: Info & ListTrack) => {
    const at = deletesAt(t);
    return at === null ? null : Math.max(0, Math.ceil((at - now()) / DAY_MS));
  };
  const rows: QueueRow[] = tracks.map((t) => ({
    id: t.id,
    title: t.title,
    artist: t.artist,
    ...senderShown(t),
    meta: [],
    mixLabel: MIX_STATUS[t.mix_status as keyof typeof MIX_STATUS] ?? null,
    duplicateOf: t.duplicate_of,
    message: t.message,
    duration: t.duration,
    peaks: t.peaks ? JSON.parse(t.peaks) : null,
    decision: t.decision,
    played: !!t.played_at,
    downloaded: !!t.downloaded_at,
    cover: playerCover(t),
    createdAt: t.created_at,
    genre: t.genre || null,
    bpm: t.bpm ? Number(t.bpm) : null,
    key: t.musical_key || null,
    callout: t.collection_id && t.collection_name ? { id: t.collection_id, name: t.collection_name } : null,
    folder: t.release_id ? { id: t.release_id, title: t.release_title ?? "Folder" } : null,
    okToPlay: !!t.sets_ok,
    daysLeft: daysLeft(t),
    mine: t.decided_by === user.actor_id,
    playedOut: !!t.played_out_at,
    shortlisted: !!shortlisted?.has(t.id),
    stemsAsked: t.stems_requested_at ? fmtDay(t.stems_requested_at) : null,
    energy: t.energy,
    cues: parseCues(t.cues, t.duration),
    facts: (
      [
        ["Sent by", t.project_track_id == null ? `${t.sender_name} · ${t.sender_verified ? "Verified email" : "Unverified email"}` : t.sender_name],
        ["Email", t.sender_email],
        ["Callout", t.collection_name],
        ["Genre", t.genre],
        ["BPM", t.bpm ? String(Math.round(t.bpm)) : null],
        ["Key", t.musical_key],
        ["Length", t.duration ? fmtTime(t.duration) : null],
        ["Format", `${t.mime === "audio/wav" ? "WAV" : "MP3"} · ${fmtBytes(t.size)}`],
        ["File", t.original_name],
        ["ISRC", t.isrc],
        ["Mix", MIX_STATUS[t.mix_status as keyof typeof MIX_STATUS]],
        ["Release", RELEASE_STATUS[t.release_status as keyof typeof RELEASE_STATUS]],
        ["AI use", t.ai_use ? AI_USE[t.ai_use] : null],
        ["Arrived", fmtDay(t.created_at)],
        ["Listened", t.played_at ? fmtDay(t.played_at) : "Not yet"],
        ["Downloaded", t.downloaded_at ? fmtDay(t.downloaded_at) : "Not yet"],
      ] as [string, string | null | undefined][]
    ).filter((f): f is [string, string] => !!f[1]),
    senderLinks: senderLinksShown(t),
    // What happened to a sent track, oldest first. A copy added from Projects was never sent.
    history: t.project_track_id != null ? [] : (
      [
        ["Sent", t.created_at],
        ["Listened", t.played_at],
        [t.decision === "kept" ? "Kept" : "Not for me", t.decision ? t.decided_at : null],
      ] as [string, number | null][]
    ).flatMap(([what, at]): [string, string][] => (at ? [[what, fmtDay(at)]] : [])),
  }));

  const params = queueParams({ get: (k) => (sp as Record<string, string | undefined>)[k] ?? null });
  const fields: FilterField[] = [
    { name: "c", label: "Collection", any: "All collections", options: collections.map((c) => ({ value: String(c.id), label: c.name })) },
    { name: "genre", label: "Genre", any: "Any genre", options: genres.map((g) => ({ value: g.genre, label: g.genre })) },
    { name: "type", label: "Type", any: "Any type", options: Object.entries(RELEASE_STATUS).map(([value, label]) => ({ value, label })) },
    { name: "bpm", label: "BPM", any: "Any tempo", options: BPM.map(([value, label]) => ({ value, label })) },
    { name: "sender", label: "Sender", any: "Everyone", options: senders.map((s) => ({ value: String(s.id), label: s.name })) },
  ];

  return (
    <div className={`desk-look ${DESK_COLUMN} pb-10`}>
      {/* On a laptop the title, the search and Filters sit in the top bar (TopBar.tsx). */}
      {card ? (
        <h1 className="sr-only lg:hidden">Review Queue</h1>
      ) : (
        <>
          <div className="mb-2 flex items-center justify-between gap-3 lg:hidden">
            <h1 className="text-[26px] font-bold leading-[1.1] tracking-[-0.02em] tab:text-[30px]">Review Queue</h1>
            <ViewToggle view="list" />
          </div>
          <QueueTools id="queue-q" className="mb-2 lg:hidden" />
        </>
      )}
      <QueueTable
        rows={rows}
        status={status[0] as "review" | "kept" | "passed" | "all"}
        tabs={STATUS.map(([key, label]) => ({ key, label, count: Number(counts[key]), href: queueHref(params, { s: key === "review" ? "" : key, old: "" }) }))}
        can={{ manage: user.role !== "member", playOut: canMarkPlayedOut(user), team: team > 0, stems, windows: !(await viewingAs()) }}
        callouts={collections.map((c) => ({ id: c.id, name: c.name, cover: playerCover({ id: 0, art_key: null, collection_id: c.id, callout_art_key: c.art_key }) ?? null, line: `Callout · ${trackCount(c.count)}` }))}
        linked={openId}
        showAll={stale ? queueHref(params, { old: "" }) : null}
        selectable={hasTracks}
        cardFor={card ? queueHref(params) : undefined}
      >
        {!hasTracks ? (
          <div className="flex flex-col items-center gap-3 px-4 py-14 text-center text-mute">
            <p>No tracks yet. Share {theLink(teamDesk(user))} to start receiving.</p>
            <ShareLink link={`${APP_URL}/${user.handle}`} desk={teamDesk(user)} />
          </div>
        ) : (
          <div className="flex flex-col items-center gap-3 px-4 py-14 text-center text-mute">
            <p>
              {search || narrowedBy(params)
                ? "No tracks match that search."
                : status[0] === "review"
                  ? "Queue is clear. New ones show up here as they arrive."
                  : "Nothing here yet."}
            </p>
            {status[0] === "review" && !search && counts.kept > 0 && (
              <Link href="/dashboard/prepare" className={DESK_PRIMARY}>
                Go to Prepare
              </Link>
            )}
            {card && <DecidedLinks kept={queueHref(params, { s: "kept" })} passed={queueHref(params, { s: "passed" })} />}
          </div>
        )}
      </QueueTable>
      <QueueFilters fields={fields} params={params} />
    </div>
  );
}
