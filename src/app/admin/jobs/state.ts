import { JOBS, LATE_AFTER_MS, type JobName, type JobRun } from "@/lib/cron";

/** How long a job may go without a run before it counts as late: its own window, or the daily one. Same rule as jobProblems. */
export const lateAfter = (j: JobName) => (JOBS[j] as { lateAfterMs?: number }).lateAfterMs ?? LATE_AFTER_MS;

/**
 * A job card's state, from the job's latest run (app_state last_run_*), not its history: an empty run of a frequent job
 * is kept as the latest run but not written to the history, so the history alone made a healthy job look late.
 */
export function cardState(j: JobName, last: JobRun | null, now: number) {
  const window = lateAfter(j);
  const late = !!last && now - last.at > window;
  const state = !last ? "Not run yet" : !last.ok ? "Failed" : late ? "Late" : "OK";
  const used = last ? Math.min(1, Math.max(0, (now - last.at) / window)) : 0;
  return { state, late, used, window } as const;
}

/** "1 h" or "26 h". */
export const hours = (ms: number) => `${ms / 3_600_000} h`;

/** What the held-uploads card says about the uploads waiting now. */
export function heldLine(held: { count: number; oldest: number | null }, now: number) {
  if (!held.count) return "No uploads waiting for the virus check.";
  const mins = held.oldest == null ? 0 : Math.max(0, Math.round((now - held.oldest) / 60_000));
  const age = mins < 120 ? `${mins} min` : `${Math.round(mins / 60)} h`;
  return `${held.count} upload${held.count === 1 ? "" : "s"} waiting, oldest ${age} ago.`;
}

export const holdReasonLabels: Readonly<Record<string, string>> = {
  scanner: "Waiting for a scanner verdict",
  ops_test: "Test upload waiting for an Ops retry",
  file: "File could not be checked",
  budget: "Sender’s daily scan limit reached",
  budget_all: "Platform’s daily scan limit reached (held before 13 Dec)",
};

export function scanRunSummary(result: unknown) {
  if (!result || typeof result !== "object" || !("delivered" in result) || typeof result.delivered !== "number") return null;
  const { delivered } = result;
  const refused = "refused" in result && typeof result.refused === "number" ? result.refused : 0;
  const expired = "gaveUp" in result && typeof result.gaveUp === "number" ? result.gaveUp : 0;
  const waiting = "waiting" in result && typeof result.waiting === "number" ? result.waiting : 0;
  return `${delivered} saved · ${refused} refused · ${expired} expired · ${waiting} deferred in this batch`;
}
