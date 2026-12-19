"use server";

import { asText } from "@/lib/clean-text";
import { allow, requestIp } from "@/lib/ratelimit";
import { declineWaitlist } from "@/lib/waitlist-no-thanks";

/** Per network, an hour: enough for anyone pressing their own link, too few to try tokens. */
const NO_THANKS_PER_IP_HOUR = 20;

/**
 * The "No thanks" button on a waitlist invite's link (a POST; opening the link changes nothing). The token is the only
 * authority. A good, used, unknown or expired link all get the same answer, so the page can't be used to test tokens;
 * only too many presses from one network get a different one.
 */
export async function noThanks(token: string): Promise<boolean> {
  if (!(await allow("waitlist_no_thanks_ip", await requestIp(), NO_THANKS_PER_IP_HOUR, 3_600_000))) return false;
  await declineWaitlist(asText(token).slice(0, 200));
  return true;
}
