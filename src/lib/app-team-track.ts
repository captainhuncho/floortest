import "server-only";
import { appTrackId } from "./app-track-id";
import { asPerson, type User } from "./db";
import { commentsFor, reviewTrack, teamSize } from "./team";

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

/**
 * The team's newest 200 comments on such a track, oldest first, or undefined where teamTrack finds none. Only what a screen shows:
 * no email or account id. The owner and admins may remove anyone's comment on their desk; everyone else only their own
 * (removeComment).
 */
export async function teamComments(u: User, rawId: string) {
  const t = await teamTrack(u, rawId);
  if (!t) return undefined;
  const rows = await asPerson(u.actor_id, () => commentsFor(t.id));
  const moderates = u.role === "owner" || u.role === "admin";
  return rows.map((c) => ({ id: c.id, body: c.body, author: c.name, createdAt: c.created_at, canDelete: moderates || c.user_id === u.actor_id }));
}
