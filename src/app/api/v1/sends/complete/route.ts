import { asText } from "@/lib/clean-text";
import { appPerson } from "@/lib/app-desk";
import { canSendMusic, SEND_OFF } from "@/lib/app-send";
import { body, fail, json, unauthorized } from "@/lib/api-v1";
import { userByHandle } from "@/lib/desk";
import { recordIncident } from "@/lib/incidents";
import { completeUpload, IntakeError, SaveUnknown, UploadHeld } from "@/lib/intake";
import { readAnalysis, readUploadId } from "@/lib/submission";

/** Room for the virus check of a large file (src/lib/scan.ts, up to 45 s in the request; a sleeping scanner means the file is held instead). */
export const maxDuration = 90;

export const runtime = "nodejs";

/**
 * Step 2: the file is in storage. { to, uploadId, duration?, bpm?, peaks? }. Checks the file and puts the track on the
 * desk: 200 { token }. 202 { held: true, message } when the virus scanner is asleep or down: the file is kept and checked
 * within about 20 minutes, then the track arrives and the "Delivered" email goes out; nothing else to send.
 */
export async function POST(req: Request) {
  const u = await appPerson(req);
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  // Checked again here, so an upload started while the switch was on can't be finished after it goes off.
  if (!(await canSendMusic(u))) return fail(SEND_OFF, 403);
  const data = await body(req);
  const receiver = await userByHandle(asText(data.to).trim().toLowerCase().slice(0, 30));
  if (!receiver) return fail("No one has that link.", 404);
  try {
    const track = await completeUpload(receiver, readUploadId(data), readAnalysis(data));
    return json({ token: track.token });
  } catch (e) {
    if (e instanceof UploadHeld) return json({ held: true, message: e.message }, 202);
    if (e instanceof IntakeError) {
      await recordIncident("upload_rejected", `App upload to @${receiver.handle} refused (${e.status})`, e.message, "/api/v1/sends/complete");
      return fail(e.message, e.status);
    }
    console.error("[v1:send:complete]", e);
    const first = e instanceof SaveUnknown ? e.cause : e;
    await recordIncident("upload_failed", `App upload to @${receiver.handle} failed`, first instanceof Error ? `${first.message}\n${first.stack ?? ""}` : String(first), "/api/v1/sends/complete");
    if (e instanceof SaveUnknown) return fail(e.message, 500);
    return fail("Your track arrived but couldn't be saved, so nothing was sent. Send it again.", 500);
  }
}
