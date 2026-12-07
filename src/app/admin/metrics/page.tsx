import { requireAdmin } from "@/lib/admin";
import Link from "next/link";
import { q } from "@/lib/db";
import { parsePeriod } from "@/lib/period";
import { fmtDuration } from "@/lib/stats";
import { DECIDE_WITHIN, northStar } from "@/lib/north-star";
import { PeriodPicker } from "../PeriodPicker";
import { conversionCounts, sourceClass, type Group } from "@/lib/seo-conversions";

const DAY = 86_400_000;
const WEEK = 7 * DAY;

/** The beta's health in a handful of numbers: are receivers activating, acting fast, and coming back? */
export default async function Metrics({ searchParams }: { searchParams: Promise<{ p?: string; from?: string; to?: string }> }) {
  await requireAdmin("metrics");
  const t = Date.now();
  const period = parsePeriod(await searchParams, t);
  const { from: since, to: until } = period;
  const median = async (sql: string, ...a: number[]) =>
    (await q.get<{ m: number | null }>(`SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY v) AS m FROM (${sql}) x`, ...a))?.m ?? null;

  const [receivers, activated, toFirstTrack, toListen, toDecide, decided, kept, senders, returning] = await Promise.all([
    q.count("SELECT COUNT(*) AS n FROM users"),
    q.count("SELECT COUNT(*) AS n FROM users u WHERE EXISTS (SELECT 1 FROM tracks t WHERE t.user_id = u.id)"),
    median("SELECT MIN(t.created_at) - u.created_at AS v FROM users u JOIN tracks t ON t.user_id = u.id GROUP BY u.id, u.created_at"),
    median("SELECT played_at - created_at AS v FROM tracks WHERE played_at IS NOT NULL AND created_at >= ? AND created_at < ?", since, until),
    median("SELECT decided_at - created_at AS v FROM tracks WHERE decided_at IS NOT NULL AND created_at >= ? AND created_at < ?", since, until),
    q.count("SELECT COUNT(*) AS n FROM tracks WHERE decision IS NOT NULL AND decided_at >= ? AND decided_at < ?", since, until),
    q.count("SELECT COUNT(*) AS n FROM tracks WHERE decision = 'kept' AND decided_at >= ? AND decided_at < ?", since, until),
    q.count("SELECT COUNT(*) AS n FROM senders"),
    q.count("SELECT COUNT(*) AS n FROM (SELECT sender_id FROM tracks GROUP BY sender_id HAVING COUNT(*) > 1) x"),
  ]);

  // Across the period, oldest first: active receivers (did anything on their desk) and tracks received.
  // Weekly bars up to about four months, monthly beyond that.
  const monthly = until - since > 120 * DAY;
  const starts: number[] = [];
  if (monthly) {
    const d = new Date(since);
    for (let m = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1); m < until; m = Date.UTC(new Date(m).getUTCFullYear(), new Date(m).getUTCMonth() + 1, 1)) starts.push(Math.max(m, since));
  } else for (let w = since; w < until; w += WEEK) starts.push(w);
  const weeks = await Promise.all(
    starts.map(async (from, i) => {
      const to = starts[i + 1] ?? until;
      const [active, tracks] = await Promise.all([
        q.count("SELECT COUNT(DISTINCT user_id) AS n FROM account_log WHERE created_at >= ? AND created_at < ?", from, to),
        q.count("SELECT COUNT(*) AS n FROM tracks WHERE created_at >= ? AND created_at < ?", from, to),
      ]);
      return { label: new Date(from).toLocaleDateString("en-GB", monthly ? { month: "short", year: "2-digit", timeZone: "UTC" } : { day: "numeric", month: "short" }), active, tracks };
    }),
  );
  const peak = Math.max(1, ...weeks.map((w) => Math.max(w.active, w.tracks)));

  // Funnel over the period: from wanting in to the first real listen.
  const funnel: [string, number][] = [
    // Still waiting plus those who since signed up (their row is gone; the account keeps when they joined; board #169).
    [
      "Joined the waitlist",
      (await q.count("SELECT COUNT(*) AS n FROM waitlist WHERE created_at >= ? AND created_at < ?", since, until)) +
        (await q.count("SELECT COUNT(*) AS n FROM users WHERE waitlist_joined_at >= ? AND waitlist_joined_at < ?", since, until)),
    ],
    // Personal invites sent, plus people who joined with a shared beta code or a friend's referral code
    // (those never create an invite), so every sign-up has a step before it and the step never tops 100%.
    [
      "Invited or used a code",
      (await q.count("SELECT COUNT(*) AS n FROM invites WHERE created_at >= ? AND created_at < ?", since, until)) +
        (await q.count(
          "SELECT COUNT(*) AS n FROM users u WHERE u.created_at >= ? AND u.created_at < ? AND NOT EXISTS (SELECT 1 FROM invites i WHERE i.code = u.invite_code)",
          since,
          until,
        )),
    ],
    ["Signed up", await q.count("SELECT COUNT(*) AS n FROM users WHERE created_at >= ? AND created_at < ?", since, until)],
    ["Got a first track", await q.count("SELECT COUNT(*) AS n FROM users u WHERE u.created_at >= ? AND u.created_at < ? AND EXISTS (SELECT 1 FROM tracks t WHERE t.user_id = u.id)", since, until)],
    ["Listened to one", await q.count("SELECT COUNT(*) AS n FROM users u WHERE u.created_at >= ? AND u.created_at < ? AND EXISTS (SELECT 1 FROM tracks t WHERE t.user_id = u.id AND t.played_at IS NOT NULL)", since, until)],
  ];
  const top = Math.max(1, ...funnel.map(([, n]) => n));
  // Uploads over the last 48 hours (attempts are only kept that long): started, delivered, refused.
  const recent = t - 2 * DAY;
  const started = await q.count("SELECT COUNT(*) AS n FROM rate_events WHERE bucket = 'upload_ip' AND created_at >= ?", recent);
  const delivered = await q.count("SELECT COUNT(*) AS n FROM tracks WHERE created_at >= ?", recent);
  const refused = await q.count("SELECT COUNT(*) AS n FROM incidents WHERE kind = 'upload_rejected' AND created_at >= ?", recent);
  const sources = await q.all<{ source: string; n: number }>(
    `SELECT source, COUNT(*)::int AS n FROM (
       SELECT source FROM waitlist WHERE source <> '' AND created_at >= ? AND created_at < ?
       UNION ALL SELECT waitlist_source FROM users WHERE waitlist_source <> '' AND waitlist_joined_at >= ? AND waitlist_joined_at < ?
       UNION ALL SELECT signup_source FROM users WHERE signup_source <> '' AND created_at >= ? AND created_at < ?
     ) s GROUP BY source ORDER BY n DESC LIMIT 6`,
    since,
    until,
    since,
    until,
    since,
    until,
  );
  // Each stage is counted separately. A person who joined from the waitlist has no waitlist role stored, so that
  // historical invite request stays unclassified instead of borrowing their later account type.
  const [waiting, joinedFromWaitlist, claimed] = await Promise.all([
    q.all<Group>("SELECT source, role, COUNT(*)::int AS n FROM waitlist WHERE created_at >= ? AND created_at < ? GROUP BY source, role", since, until),
    q.all<Group>("SELECT waitlist_source AS source, NULL::text AS role, COUNT(*)::int AS n FROM users WHERE waitlist_joined_at >= ? AND waitlist_joined_at < ? GROUP BY waitlist_source", since, until),
    q.all<Group>("SELECT signup_source AS source, kind AS role, COUNT(*)::int AS n FROM users WHERE created_at >= ? AND created_at < ? GROUP BY signup_source, kind", since, until),
  ]);
  const inviteConversions = conversionCounts([...waiting, ...joinedFromWaitlist], "invite");
  const accountConversions = conversionCounts(claimed, "account");
  // Visit counts are daily buckets, not people or Search Console clicks. Only new ref:-prefixed rows establish
  // provenance; legacy unprefixed sources and UTM tags cannot be safely called organic search.
  const visitStartDay = new Date(since + (since % DAY ? DAY : 0)).toISOString().slice(0, 10);
  const landingSources = await q.all<{ source: string; n: number }>(
    "SELECT source, SUM(n)::int AS n FROM visit_counts WHERE kind = 'visit' AND day >= ? AND day <= ? GROUP BY source",
    visitStartDay,
    period.toDate,
  );
  const searchLandings = landingSources.reduce((n, row) => n + (sourceClass(row.source) === "organic" ? Number(row.n) : 0), 0);
  const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "–");
  // The north star over the last 8 weeks whose tracks have all had their 7 days (whatever period is picked above).
  const nsEnd = t - DECIDE_WITHIN;
  const ns = await northStar(q, Array.from({ length: 8 }, (_, i) => nsEnd - (8 - i) * WEEK), nsEnd, t);
  const nsSplit: [string, { tracks: number; decided: number }][] = [
    ...Object.entries(ns.byPlan).sort(([a], [b]) => ["free", "pro", "team"].indexOf(a) - ["free", "pro", "team"].indexOf(b)).map(([plan, r]) => [plan[0].toUpperCase() + plan.slice(1), r] as [string, typeof r]),
    ["Solo desks", ns.bySize.solo],
    ["Team desks", ns.bySize.team],
  ];
  const dur = (ms: number | null) => (ms == null ? "–" : fmtDuration(ms));

  const lower = period.key === "custom" ? period.label : period.label.toLowerCase();
  const cards = [
    ["growth", "Activated", pct(activated, receivers), `${activated} of ${receivers} receivers got a first track, all time`],
    ["growth", "Sign-up → first track", dur(toFirstTrack), "median, all time"],
    ["monitor", "Delivery → first listen", dur(toListen), `median, ${lower}`],
    ["monitor", "Delivery → decision", dur(toDecide), `median, ${lower}`],
    ["monitor", "Keep rate", pct(kept, decided), `${kept} kept of ${decided} decided, ${lower}`],
    ["support", "Returning senders", pct(returning, senders), `${returning} of ${senders} sent more than once, all time`],
  ];

  return (
    <div className="space-y-10">
      <div className="space-y-4">
        <h1 className="text-3xl font-bold tracking-tight">Beta metrics</h1>
        <PeriodPicker path="/admin/metrics" period={period} />
      </div>
      <nav aria-label="Metrics sections" className="flex flex-wrap gap-3 text-sm">
        <a href="#acquisition-h" className="text-lime underline-offset-4 hover:underline">Acquisition</a>
        <a href="#ns-h" className="text-lime underline-offset-4 hover:underline">Product health</a>
        <a href="#funnel-h" className="text-lime underline-offset-4 hover:underline">Funnel</a>
      </nav>
      <section aria-labelledby="acquisition-h" data-area="growth" className="card area-card space-y-4 p-5">
        <div>
          <h2 id="acquisition-h" className="text-lg font-semibold">Search acquisition</h2>
          <p className="mt-1 text-sm text-mute">Traffic arriving from a recognized search-engine referrer, followed by two separate receiver actions. These are not one person-level funnel.</p>
        </div>
        <div className="grid gap-3 md:grid-cols-3">
          <div className="rounded-md border border-line p-4">
            <p className="label">Search landing sessions</p>
            <p className="mt-2 text-3xl font-bold tnum">{searchLandings.toLocaleString("en")}</p>
            <p className="mt-1 text-sm text-mute">One first landing per consented browser tab session; reloads do not add another. Not unique people or Google Search clicks.</p>
          </div>
          {([ ["Qualified invite requests", inviteConversions], ["Claimed links", accountConversions] ] as const).map(([label, counts]) => (
            <div key={label} className="rounded-md border border-line p-4">
              <p className="label">{label}</p>
              <p className="mt-2 text-3xl font-bold tnum">{counts.likelyOrganic.toLocaleString("en")}</p>
              <p className="mt-1 text-sm text-mute">Likely organic of {counts.qualified} qualified</p>
              <p className="mt-2 text-xs text-mute">{counts.unattributed} source unknown · {counts.unknownRole} role unknown</p>
            </div>
          ))}
        </div>
        <p className="text-xs text-mute">Search landing counts start with the new tagged source format; older visits cannot be reliably separated from campaign tags. The visit counter requires cookie consent and groups by day. <Link href="/admin/visits" className="text-lime underline underline-offset-2">Explore visits</Link>. Search Console holds search result clicks and impressions separately.</p>
      </section>
      <section aria-labelledby="ns-h" data-area="growth" className="card area-card space-y-4 p-5">
        <div>
          <h2 id="ns-h" className="label flex items-center gap-2">
            <span aria-hidden className="area-dot size-1.5 rounded-full" />
            North star: decided within 7 days
          </h2>
          <p className="mt-2 text-3xl font-bold tnum">{pct(ns.total.decided, ns.total.tracks)}</p>
          <p className="mt-1 text-sm text-mute">
            {ns.total.decided} of {ns.total.tracks} tracks got Keep or Not for me within 7 days of arriving, last 8 full weeks. A track counts once its 7 days are over; one deleted without a decision counts as not decided. Plan is today&apos;s plan.
          </p>
        </div>
        <ol className="grid grid-cols-4 gap-2 sm:grid-cols-8" aria-label="By week">
          {ns.weeks.map((w) => (
            <li key={w.from} className="rounded-md border border-line p-2 text-center">
              <p className="text-xs text-mute">{new Date(w.from).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" })}</p>
              <p className="text-sm font-bold tnum">{pct(w.decided, w.tracks)}</p>
              <p className="text-xs text-mute tnum">{w.tracks} tracks</p>
            </li>
          ))}
        </ol>
        <p className="text-sm text-mute">{nsSplit.map(([k, r]) => `${k} ${pct(r.decided, r.tracks)} (${r.tracks})`).join(" · ")}</p>
      </section>
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {cards.map(([area, k, v, sub]) => (
          <li key={k} data-area={area} className="card area-card p-5">
            <p className="label flex items-center gap-2">
              <span aria-hidden className="area-dot size-1.5 rounded-full" />
              {k}
            </p>
            <p className="mt-2 text-3xl font-bold tnum">{v}</p>
            <p className="mt-1 text-sm text-mute">{sub}</p>
          </li>
        ))}
      </ul>
      <section aria-labelledby="funnel-h" data-area="growth" className="space-y-3">
        <h2 id="funnel-h" className="text-lg font-semibold">Funnel, {lower}</h2>
        <ul className="space-y-2">
          {funnel.map(([label, n], i) => (
            <li key={label} className="grid grid-cols-[12rem_1fr_6rem] items-center gap-3 text-sm">
              <span>{label}</span>
              <span className="h-2 rounded-full bg-ink-3"><span className="area-dot block h-2 rounded-full" style={{ width: `${(n / top) * 100}%` }} /></span>
              <span className="text-right tnum">{n}{i > 0 && funnel[i - 1][1] ? <span className="text-mute"> · {pct(n, funnel[i - 1][1])}</span> : null}</span>
            </li>
          ))}
        </ul>
        <p className="text-sm text-mute">
          Uploads, last 48 hours: {started} started · {delivered} delivered ({pct(delivered, started)}) · {refused} refused (see Incidents → Upload refused).
          {sources.length ? ` Top form sources: ${sources.map((s) => `${s.source} (${s.n})`).join(", ")}.` : ""} Consented website visits are in Ops → Product → Visits; Vercel Analytics is a separate source.
        </p>
      </section>
      <section>
        <h2 className="text-lg font-semibold">{monthly ? "By month" : "By week"}, {lower}</h2>
        <p className="mt-1 text-sm text-mute">
          <span className="mr-1 inline-block h-2 w-2 rounded-sm bg-lime" /> Active receivers <span data-area="monitor" className="area-dot ml-3 mr-1 inline-block h-2 w-2 rounded-sm" /> Tracks received
        </p>
        <div className="mt-4 grid items-end gap-2" style={{ height: 180, gridTemplateColumns: `repeat(${weeks.length}, minmax(0, 1fr))` }}>
          {weeks.map((w) => (
            <div key={w.label} className="flex h-full flex-col justify-end">
              <div className="flex flex-1 items-end justify-center gap-1">
                <div title={`${w.active} active`} className="w-1/3 rounded-sm bg-lime" style={{ height: `${(w.active / peak) * 100}%`, minHeight: w.active ? 3 : 0 }} />
                <div title={`${w.tracks} tracks`} data-area="monitor" className="area-dot w-1/3 rounded-sm" style={{ height: `${(w.tracks / peak) * 100}%`, minHeight: w.tracks ? 3 : 0 }} />
              </div>
              <p className="mt-2 text-center text-xs text-mute">{w.label}</p>
              <p className="text-center text-xs tnum">
                {w.active} · {w.tracks}
              </p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
