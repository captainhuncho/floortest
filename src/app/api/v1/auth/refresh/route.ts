import { asText } from "@/lib/clean-text";
import { refreshAppSession } from "@/lib/app-auth";
import { body, fail, json, unauthorized } from "@/lib/api-v1";

export const runtime = "nodejs";

/**
 * { refreshToken } → new { accessToken, refreshToken, expiresIn }. The old refresh token stops working. An unconfirmed
 * email gets 403 { needsVerify: true }: sign in again for the confirmation code.
 */
export async function POST(req: Request) {
  const t = await refreshAppSession(asText((await body(req)).refreshToken));
  if (!t) return unauthorized();
  if ("needsVerify" in t) return fail("Confirm your email: sign in again for a 6-digit code.", 403, { needsVerify: true });
  return json(t);
}
