import "server-only";

import { q } from "@/lib/db";
import { normalEmail } from "@/lib/email-normal";

/**
 * Whether this waitlist address already has an account, so Ops' "invite from the waitlist" skips it: a sign-up can race
 * past the waitlist delete and leave a row behind (Safety, board #169). Matched without case, like the sweep.
 */
export async function waitlistEmailHasAccount(email: string) {
  return !!(await q.get("SELECT 1 FROM users WHERE lower(email) = ?", normalEmail(email)));
}
