import type { User } from "@/lib/db";
import { switchOn } from "@/lib/switches";

/**
 * Whether this account may send music from FloorTest: the same check as the website's Send page, sidebar and Account
 * (not a team member, and the "Send music between desks" switch covers the desk). App desks are always the owner today.
 */
export async function canSendMusic(u: User) {
  return u.role !== "member" && (await switchOn("send_music", u));
}

/** The one answer when sending is off, whatever link was named, so it can't be used to check whether a link exists. */
export const SEND_OFF = "Sending from FloorTest is off for now.";
