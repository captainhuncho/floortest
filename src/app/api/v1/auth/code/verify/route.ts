import { asText } from "@/lib/clean-text";
import { audit } from "@/lib/audit";
import { body, fail, json } from "@/lib/api-v1";
import { isDeviceId } from "@/lib/app-email-code";
import { issueAppSession } from "@/lib/app-auth";
import { q } from "@/lib/db";
import { normalEmail } from "@/lib/email-normal";
import { appLoginDevice, checkLoginCode, CODE_TOO_LONG, confirmOnFirstCode } from "@/lib/login-code";
import { requestIp } from "@/lib/ratelimit";
import { appSignInAlert, checkSecondFactor } from "@/lib/security";
import { issueTicket, spendTicket, ticketUser } from "@/lib/two-step-ticket";
import { guardTwoStep } from "@/lib/two-step-limits";

export const runtime = "nodejs";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const TICKET_GONE = "That took too long. Sign in again.";

const label = (v: unknown) => asText(v ?? "FloorTest app").slice(0, 100);

/**
 * Sign in with an emailed code, step 2 (board #150). { email, deviceId, pass, code, device? } → tokens; on an account with
 * two-step on, { needsCode, ticket } instead, then { ticket, code, device? } with the authenticator or a recovery code.
 */
export async function POST(req: Request) {
  const b = await body(req);
  if (b.ticket !== undefined) return secondStep(asText(b.ticket), asText(b.code), label(b.device));
  const email = normalEmail(asText(b.email)).slice(0, 200);
  if (!EMAIL.test(email) || !isDeviceId(b.deviceId)) return fail(CODE_TOO_LONG, 401);
  const checked = await checkLoginCode(email, appLoginDevice(b.deviceId), asText(b.pass).slice(0, 200), asText(b.code), await requestIp());
  if ("error" in checked) return fail(checked.error, checked.limited ? 429 : 401);
  const { user } = checked;
  if (user.suspended_at) return fail("This account is suspended.", 403);
  if (!user.email_verified_at) await confirmOnFirstCode(user.id);
  // Two-step still applies after the code (the first-code reset above has already turned it off for an unconfirmed account).
  if (await q.get("SELECT 1 FROM users WHERE id = ? AND totp_enabled_at IS NOT NULL", user.id))
    return fail("Enter the code from your authenticator app.", 401, { needsCode: true, ticket: await issueTicket(user.id) });
  const tokens = await issueAppSession(user.id, label(b.device));
  await audit(user.id, "signed_in", "with the app, by email code");
  await appSignInAlert(user.id, "email code");
  return json(tokens);
}

/** The authenticator (or recovery) code after the emailed one: the same holds as every other two-step page. */
async function secondStep(ticket: string, code: string, device: string) {
  const userId = await ticketUser(ticket);
  if (!userId) return fail(TICKET_GONE, 401);
  const tried = await guardTwoStep(userId, () => checkSecondFactor(userId, code.trim().slice(0, 40)));
  if ("held" in tried) return fail(tried.held.error, 429, { holdLeft: tried.held.holdLeft, needsCode: true });
  if ("wrong" in tried) return fail("That code didn't work.", 401, { needsCode: true });
  if (!(await spendTicket(ticket, userId))) return fail(TICKET_GONE, 401);
  if (await q.get("SELECT 1 FROM users WHERE id = ? AND suspended_at IS NOT NULL", userId)) return fail("This account is suspended.", 403);
  const tokens = await issueAppSession(userId, device);
  const how = `email code and ${tried.result === "code" ? "two-step" : "recovery code"}`;
  await audit(userId, "signed_in", `with the app, by ${how}`);
  await appSignInAlert(userId, how);
  return json(tokens);
}
