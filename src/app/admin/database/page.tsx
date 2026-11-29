import { requireAdmin } from "@/lib/admin";
import { q } from "@/lib/db";
import { fmtBytes } from "@/lib/format";
import { neonLive } from "@/lib/neon-ops";
import { MonoStat, PageHead, StatusPill } from "../PinParts";

export const metadata = { title: "Database — FloorTest admin" };
export const dynamic = "force-dynamic";

type PgStatus = { database: string; version: string; bytes: number; connections: number; migrations: number };

const duration = (seconds: number) => {
  if (seconds >= 86_400 && seconds % 86_400 === 0) return `${seconds / 86_400} day${seconds === 86_400 ? "" : "s"}`;
  if (seconds >= 3_600 && seconds % 3_600 === 0) return `${seconds / 3_600} hours`;
  return `${Math.round(seconds / 60)} min`;
};

async function postgresStatus(): Promise<PgStatus> {
  const [db, connections, migrations] = await Promise.all([
    q.get<{ database: string; version: string; bytes: number }>(
      "SELECT current_database() AS database, current_setting('server_version') AS version, pg_database_size(current_database())::bigint AS bytes",
    ),
    q.get<{ n: number }>("SELECT COUNT(*)::int AS n FROM pg_stat_activity WHERE datname = current_database()"),
    q.get<{ n: number }>("SELECT COUNT(*)::int AS n FROM schema_migrations"),
  ]);
  return { database: db?.database ?? "unknown", version: db?.version ?? "unknown", bytes: Number(db?.bytes ?? 0), connections: Number(connections?.n ?? 0), migrations: Number(migrations?.n ?? 0) };
}

export default async function Database() {
  await requireAdmin("storage");
  const [pg, neon] = await Promise.all([postgresStatus(), neonLive()]);
  const project = neon.data?.project;
  const primary = neon.data?.branches.find((b) => b.primary) ?? neon.data?.branches.find((b) => b.name === "production") ?? neon.data?.branches[0];
  const endpoint = neon.data?.endpoints.find((e) => e.branch_id === primary?.id && e.type === "read_write") ?? neon.data?.endpoints.find((e) => e.type === "read_write");
  const min = endpoint?.autoscaling_limit_min_cu ?? project?.default_endpoint_settings?.autoscaling_limit_min_cu;
  const max = endpoint?.autoscaling_limit_max_cu ?? project?.default_endpoint_settings?.autoscaling_limit_max_cu;
  const suspend = endpoint?.suspend_timeout_seconds ?? project?.default_endpoint_settings?.suspend_timeout_seconds;
  const retention = project?.history_retention_seconds;
  const restoreReady = (retention ?? 0) >= 7 * 86_400;

  return (
    <div className="space-y-8">
      <PageHead eyebrow="Platform" title="Database & Neon">
        Live production database health, recovery readiness and compute boundaries. Neon control-plane reads do not wake a suspended compute.
      </PageHead>

      <div className="grid items-start gap-6 sm:grid-cols-2 xl:grid-cols-4">
        <MonoStat i={0} label="Database" value={fmtBytes(pg.bytes)} caption={`${pg.database} · Postgres ${pg.version}`} />
        <MonoStat i={1} label="Connections now" value={String(pg.connections)} caption={`${pg.migrations} migrations applied`} tone={pg.connections > 15 ? "amber" : "lime"} />
        <MonoStat i={2} label="Restore history" value={retention === undefined ? "—" : duration(retention)} caption={restoreReady ? "Seven-day recovery is configured" : neon.configured ? "Needs seven days before launch" : "Connect Neon to verify"} tone={restoreReady ? "lime" : "amber"} />
        <MonoStat i={3} label="Autoscaling" value={min !== undefined && max !== undefined ? `${min}–${max} CU` : "—"} caption={suspend === undefined ? "Connect Neon to verify" : suspend === 0 ? "Always on" : `Sleeps after ${duration(suspend)} idle`} tone={max !== undefined && max > 8 ? "amber" : "violet"} />
      </div>

      <section aria-labelledby="guard-h" className="admin-panel space-y-4 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 id="guard-h" className="text-lg font-semibold">Launch safeguards</h2>
            <p className="text-sm text-mute">The controls that prevent another quota outage and make recovery believable.</p>
          </div>
          <StatusPill tone={neon.data ? "lime" : neon.configured ? "danger" : "amber"}>{neon.data ? "Live" : neon.configured ? "Unavailable" : "Setup needed"}</StatusPill>
        </div>
        {neon.problem && <p role="status" className="rounded-md border border-line bg-ink-3 px-4 py-3 text-sm text-mute">{neon.problem}</p>}
        <ul className="grid gap-3 md:grid-cols-2">
          <Check title="Paid capacity" ok={true} detail="Neon Launch confirmed 23 Nov 2026; Free-plan compute quota no longer stops production." />
          <Check title="Spending notification" ok={true} detail="$20 organization alert verified in Neon on 23 Nov 2026; current billing remains in Neon." />
          <Check title="Point-in-time recovery" ok={restoreReady} detail={retention === undefined ? "Waiting for the Neon control-plane connection." : `${duration(retention)} retained for instant restore and time travel.`} />
          <Check title="Recovery drill" ok={false} detail="A real Neon point-in-time restore into an isolated branch is still required." />
          <Check title="Production branch" ok={!!primary} detail={primary ? `${primary.name} · ${primary.protected ? "protected" : "not protected"} · ${primary.current_state ?? "state unavailable"}` : "Waiting for the Neon control-plane connection."} />
          <Check title="Compute boundary" ok={min !== undefined && max !== undefined} detail={min !== undefined && max !== undefined ? `${min}–${max} CU${suspend !== undefined ? ` · ${suspend === 0 ? "always on" : `sleep after ${duration(suspend)}`}` : ""}. Change only after a recorded load test.` : "Waiting for the Neon control-plane connection."} />
        </ul>
      </section>

      {neon.data && (
        <section aria-labelledby="branches-h" className="space-y-3">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div>
              <h2 id="branches-h" className="text-lg font-semibold">Branches and computes</h2>
              <p className="text-sm text-mute">Read from Neon at {new Date(neon.data.readAt).toISOString().slice(0, 19).replace("T", " ")} UTC.</p>
            </div>
            <span className="font-mono text-xs text-faint">{project?.region_id ?? "region unavailable"}</span>
          </div>
          <div className="overflow-x-auto rounded-md border border-line">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-line text-mute"><tr>{["Branch", "Protection", "State", "Compute", "Last active"].map((h) => <th key={h} className="px-4 py-2.5 font-medium">{h}</th>)}</tr></thead>
              <tbody className="divide-y divide-line">
                {neon.data.branches.map((branch) => {
                  const compute = neon.data!.endpoints.find((e) => e.branch_id === branch.id && e.type === "read_write");
                  return <tr key={branch.id}>
                    <td className="px-4 py-3"><span className="font-medium">{branch.name}</span>{branch.primary && <span className="ml-2 text-xs text-lime">primary</span>}</td>
                    <td className="px-4 py-3 text-mute">{branch.protected ? "Protected" : "Not protected"}</td>
                    <td className="px-4 py-3 text-mute">{branch.current_state ?? "—"}</td>
                    <td className="px-4 py-3 font-mono text-xs">{compute ? `${compute.autoscaling_limit_min_cu ?? "?"}–${compute.autoscaling_limit_max_cu ?? "?"} CU` : "—"}</td>
                    <td className="px-4 py-3 text-mute">{compute?.last_active ? new Date(compute.last_active).toLocaleString("en-GB") : "—"}</td>
                  </tr>;
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}

function Check({ title, ok, detail }: { title: string; ok: boolean; detail: string }) {
  return <li className="rounded-md border border-line p-4"><div className="flex items-center justify-between gap-3"><h3 className="font-semibold">{title}</h3><StatusPill tone={ok ? "lime" : "amber"}>{ok ? "Ready" : "Action"}</StatusPill></div><p className="mt-2 text-sm text-mute">{detail}</p></li>;
}
