import "server-only";
import { appTrackId } from "./app-track-id";
import { asPerson, type User } from "./db";
import { reviewTrack, teamSize } from "./team";

/**
 * A track the desk's team can talk about from the app (comments, shortlist), or undefined. The website shows these
 * tools only on a desk with a team (ReviewPanel), so a desk without one gets the same "Not found" as a missing or
 * someone else's track. The lookup runs as the person (B8), as the website's does.
 */
export async function teamTrack(u: User, rawId: string) {
  const id = appTrackId(rawId);
  if (!id || !(await teamSize(u.id))) return undefined;
  return asPerson(u.actor_id, () => reviewTrack(u, id));
}
