import { asText } from "@/lib/clean-text";
import { canResend, checkCode, CodeError, confirmedEmail, sendCode } from "@/lib/sender-code";
import { readJsonObject } from "@/lib/api-v1";
import { PUBLIC_JSON_MAX } from "@/lib/body-limit";
import { ipFrom } from "@/lib/ratelimit";
import { BOT_MESSAGE, passedTurnstile } from "@/lib/turnstile";
import { knownEmail, newEmail, normalEmail } from "@/lib/email-normal";
import { senderTermsState } from "@/lib/terms-record";

const bad = (error: string, status = 400) => Response.json({ error }, { status });

/** Is this email already confirmed in this browser? Answers only for the email asked about. */
export async function GET(req: Request) {
  const email = normalEmail(new URL(req.url).searchParams.get("email") ?? "");
  const confirmed = !!email && (await confirmedEmail()) === email;
  // Whether the Terms tick is needed is told only for the email this browser confirmed, never for any other.
  return Response.json({ confirmed, ...(confirmed ? await termsState(email) : {}) }, { headers: { "Cache-Control": "no-store" } });
}

/** Whether this confirmed sender must tick the Terms before sending (lib/terms-record.ts senderTermsState). */
const termsState = senderTermsState;

/** send: bot check, then email a code. resend: a new code after a recent send. check: the typed code; sets the cookie. */
export async function POST(req: Request) {
  const read = await readJsonObject(req, PUBLIC_JSON_MAX);
  if (read === "too big") return Response.json({ error: "That request is too big." }, { status: 413 });
  const body = read ?? {};
  // A first code is written to a new address; a resend or a check finds the code already sent.
  const email = body.action === "send" ? newEmail(body.email) : knownEmail(body.email);
  if (!email) return bad("Enter a valid email.");
  const ip = ipFrom(req.headers);
  try {
    if (body.action === "send") {
      if (!(await passedTurnstile(body.turnstile, ip, "send"))) return bad(BOT_MESSAGE, 403);
      await sendCode(email, ip, "human");
    } else if (body.action === "resend") {
      if (!(await canResend(email))) return bad("Start again to get a new code.", 403);
      await sendCode(email, ip, "resend");
    } else if (body.action === "check") {
      await checkCode(email, asText(body.code).slice(0, 12));
      return Response.json({ ok: true, ...(await termsState(email)) });
    } else return bad("Unknown request.");
    return Response.json({ ok: true });
  } catch (e) {
    if (e instanceof CodeError) return bad(e.message);
    throw e;
  }
}
