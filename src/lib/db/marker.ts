import { createHash } from "node:crypto";

/**
 * The marker in each online database: a comment on its `public` schema that says "live" or "test", with a fingerprint of
 * that database's own host name. The owner sets it once by hand (docs/operations.md, Database markers); nothing in the
 * code can. The deploy reads it before any migration, so one environment's deploy can't change the other's database even
 * if their saved addresses were swapped. A copy carries the comment along but has another host name, so it never passes
 * for the original. It guards against a mix-up, not an attacker.
 */

/**
 * Who wants to migrate: a deploy to live or test, a script nobody told which ("unsaid"), the app as it starts, or the
 * practice restore into an empty copy. "app" and "copy" are only ever written in the code: no setting gives them.
 */
export type Asker = "live" | "test" | "unsaid" | "app" | "copy";

/** A deploy stopped by the marker. Its message is one of the fixed sentences below, so it may go in the public log. */
export class MarkerStop extends Error {}

const STOP = {
  other: "Stopped before any change: this database is marked for the other environment.",
  copy: "Stopped before any change: this marker was made for a different database. It may be a copy or a restore.",
  missing: "Stopped before any change: this database has no marker and a migration is waiting.",
  unsaid: "Stopped before any change: a migration is waiting and nobody said which database is expected, live or test.",
  marked: "Stopped before any change: a practice restore needs a database that has no marker of its own.",
};
export const NOT_MARKED = "Warning: this database has no marker yet. No migration was waiting.";
export const APP_SKIPPED = "Migrations are waiting. The app doesn't run them on an online database: a deploy does.";

const ON_VERCEL: Record<string, string> = { production: "live", preview: "test" };

/** Which database a deploy expects. DATABASE_EXPECTED wins; on Vercel's own builders VERCEL_ENV says it. Nothing else counts. */
export function expectedMarker(vars: Record<string, string | undefined>): Asker {
  const said = vars.DATABASE_EXPECTED ?? ON_VERCEL[vars.VERCEL_ENV ?? ""];
  return said === "live" || said === "test" ? said : "unsaid";
}

export const fingerprint = (host: string) => createHash("sha256").update(host).digest("hex");

/**
 * What to do about a database on `host` ("" when its address couldn't be read as one host) whose marker is `comment`.
 * Throws MarkerStop to stop; otherwise says whether waiting migrations may run, and what to log.
 */
export function checkMarker(asker: Asker, comment: string | null, host: string, waiting: boolean): { run: boolean; say?: string } {
  if (asker === "app") return waiting ? { run: false, say: APP_SKIPPED } : { run: true };
  // Postgres's own comment ("standard public schema") and anything else unreadable count as no marker.
  const [, word, print] = /^floortest (live|test) ([0-9a-f]{64})$/.exec(comment?.trim() ?? "") ?? [];
  const own = !!word && !!host && print === fingerprint(host);
  if (asker === "copy") {
    if (own || !host) throw new MarkerStop(STOP.marked);
    return { run: true };
  }
  if (asker === "unsaid") {
    if (waiting) throw new MarkerStop(STOP.unsaid);
    return { run: true };
  }
  if (!word) {
    if (waiting) throw new MarkerStop(STOP.missing);
    return { run: true, say: NOT_MARKED };
  }
  if (word !== asker) throw new MarkerStop(STOP.other);
  if (!own) throw new MarkerStop(STOP.copy);
  return { run: true, say: "Database marker checked." };
}
