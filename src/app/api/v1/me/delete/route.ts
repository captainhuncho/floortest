import { asText } from "@/lib/clean-text";
import { appUser } from "@/lib/app-auth";
import { body, fail, json, unauthorized } from "@/lib/api-v1";
import { requestDeletion, UNDO_MS } from "@/lib/account-deletion";
import { DELETE_PHRASE, deletePhraseOk } from "@/lib/delete-phrase";
import { codeStepUp } from "@/lib/step-up";

export const runtime = "nodejs";

/**
 * Delete my account from the app: { confirm: "DELETE FLOORTEST", code? } → { deleted: true, restoreUntil }. The same
 * rules as Settings on the website (owner, 15 and 18 Nov): the typed phrase, the two-step code when it's on, no password.
 * Only the signed-in person's own account (from the token, never the body). Works before the Terms are agreed, like the
 * website. requestDeletion switches the account off and ends every session (app and web) in one transaction; signing in
 * on the website within 14 days restores it.
 */
export async function POST(req: Request) {
  const u = await appUser(req);
  if (!u) return unauthorized();
  const b = await body(req);
  if (!deletePhraseOk(b.confirm)) return fail(`Type ${DELETE_PHRASE} to confirm. Nothing has been deleted.`, 400);
  const problem = await codeStepUp(u.id, asText(b.code).slice(0, 40));
  if (problem) return fail(problem, problem.startsWith("Too many") ? 429 : 403, { needsCode: true });
  const requested = await requestDeletion(u.id);
  if (requested === null) return unauthorized();
  return json({ deleted: true, restoreUntil: requested + UNDO_MS });
}
