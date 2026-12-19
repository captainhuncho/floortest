import { recordIncidentOnce } from "../incidents";
import { countMissing, getDb } from "./client";

const DAY = 24 * 3_600_000;

/**
 * The app never runs migrations on an online database (marker.ts), so a deploy that skipped them has to be noticed. Never
 * during a normal deploy: its migrations are in before the new version exists, and the old one only looks for its own.
 */
export async function missingUpdates(): Promise<string[]> {
  return said(await countMissing(await getDb()));
}

const said = (n: number) => (n ? [`The database is missing ${n} ${n === 1 ? "update" : "updates"} that this version needs.`] : []);

/** One urgent incident a day while updates are missing. Never throws: the job that calls it goes on. */
export async function reportMissingUpdates() {
  try {
    const n = await countMissing(await getDb());
    for (const problem of said(n)) await recordIncidentOnce("migrations_missing", DAY, "server_error", problem, `Run a deploy to add ${n === 1 ? "it" : "them"}. Steps: docs/operations.md, Database markers.`);
  } catch (e) {
    console.error("[migrations] could not check", e);
  }
}
