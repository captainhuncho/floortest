import { recordIncidentOnce } from "../incidents";
import { countMissing, getDb } from "./client";

const DAY = 24 * 3_600_000;

/** The app never runs migrations on an online database (marker.ts), so a deploy that skipped them has to be noticed. */
export async function missingUpdates(): Promise<string[]> {
  const n = await countMissing(await getDb());
  return n ? [`The database is missing ${n} update(s) this version needs.`] : [];
}

/** One urgent incident a day while updates are missing. Never throws: the job that calls it goes on. */
export async function reportMissingUpdates() {
  try {
    const [problem] = await missingUpdates();
    if (problem) await recordIncidentOnce("migrations_missing", DAY, "server_error", problem, "A deploy runs them: docs/operations.md, Database markers.");
  } catch (e) {
    console.error("[migrations] could not check", e);
  }
}
