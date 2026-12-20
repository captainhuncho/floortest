import { asText } from "@/lib/clean-text";
import { appPerson } from "@/lib/app-desk";
import { canSendMusic, SEND_OFF } from "@/lib/app-send";
import { body, fail, json, unauthorized } from "@/lib/api-v1";
import { userByHandle } from "@/lib/desk";
import { IntakeError, startUpload } from "@/lib/intake";
import { ipFrom } from "@/lib/ratelimit";
import { unheardAfterWindow } from "@/lib/plans";
import { sentBy } from "@/lib/sent";
import { readSubmission } from "@/lib/submission";
import { receiptToken } from "@/lib/receipt-token";

export const runtime = "nodejs";

/**
 * What you've sent and how far each one got. The receiver's keep/pass decision is private and never included, and neither
 * is when a file left the desk (it would give the decision away); `notListened` turns on 90 days after an unplayed send.
 */
export async function GET(req: Request) {
  const u = await appPerson(req);
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  // Closed with the rest of sending, as the website's Send page hides the history too (board #231).
  if (!(await canSendMusic(u))) return fail(SEND_OFF, 403);
  const rows = await sentBy(u);
  return json({
    sends: rows.map((r) => ({
      token: receiptToken(r), title: r.title, artist: r.artist, receiver: r.receiver, handle: r.handle, sentAt: r.created_at,
      listenedAt: r.played_at, downloadedAt: r.downloaded_at, repliedAt: r.replied_at, playedOutAt: r.played_out_at, notListened: unheardAfterWindow(r),
    })),
  });
}

/**
 * Step 1 of sending a track from your account: { to, title, artist, genre, mix_status, release_status, ai_use, fileName, size, ... }
 * (the same fields and rules as the website). Returns { uploadId, target }: PUT the file to target.url with target.headers,
 * then call /api/v1/sends/complete. The bytes go straight to storage, never through here. 403 when the "Send music
 * between desks" switch doesn't cover this desk (the same answer for any link).
 */
export async function POST(req: Request) {
  const u = await appPerson(req);
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  if (!(await canSendMusic(u))) return fail(SEND_OFF, 403);
  const data = await body(req);
  const receiver = await userByHandle(asText(data.to).trim().toLowerCase().slice(0, 30));
  if (!receiver) return fail("No one has that link.", 404);
  const read = await readSubmission(data, receiver, u);
  if ("error" in read) return fail(read.error, read.status);
  try {
    return json(await startUpload(receiver, read.meta, read.size, ipFrom(req.headers)));
  } catch (e) {
    if (e instanceof IntakeError) return fail(e.message, e.status);
    console.error("[v1:send:start]", e);
    return fail("Couldn't start the upload. Nothing was sent. Try again in a minute: your details are still here.", 500);
  }
}
