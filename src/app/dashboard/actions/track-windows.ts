"use server";

/**
 * What the Review Queue's small windows show for one track (board #663): the team's comments, and the stems by name and
 * size. Reads only, with the review page's own checks. null means there is nothing to open: another desk's track, a
 * missing or removed one, a bad id, or too many tries.
 */
import { rateKey } from "@/lib/app-desk";
import { appTrackId } from "@/lib/app-track-id";
import { teamComments } from "@/lib/app-team-track";
import { requireUser } from "@/lib/auth";
import { asPerson } from "@/lib/db";
import { featureOn } from "@/lib/features";
import { isProjectCopy } from "@/lib/project-track-actions";
import { allow } from "@/lib/ratelimit";
import { stemNames } from "@/lib/stems";
import { reviewTrack } from "@/lib/team";

const READS_AN_HOUR = 600;
const HOUR = 3_600_000;

/** Oldest first, at most 200; null as well on a desk with no team, where the review page shows no comments. */
export async function trackComments(trackId: number) {
  const u = await requireUser();
  // One limit with the app's route.
  if (!(await allow("app_comments_read", rateKey(u), READS_AN_HOUR, HOUR))) return null;
  return (await teamComments(u, String(trackId))) ?? null;
}

/** null as well where the review page shows no stems: the feature is off for the desk, or the track is a copy from Projects. */
export async function trackStems(trackId: number) {
  const u = await requireUser();
  if (!(await allow("track_stems_read", rateKey(u), READS_AN_HOUR, HOUR))) return null;
  const id = appTrackId(String(trackId));
  if (!id || !(await featureOn("stems", { id: u.id, plan: u.plan }))) return null;
  return asPerson(u.actor_id, async () => {
    if (!(await reviewTrack(u, id)) || (await isProjectCopy(u.id, id))) return null;
    return stemNames(id);
  });
}
