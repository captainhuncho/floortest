/** Why a track won't play: the app refused it (it is gone, or this person may no longer hear it), or it couldn't be reached. */
export type PlayerFault = "gone" | "connection";

const ASK_MS = 10_000;
const REFUSED = new Set([401, 403, 404, 410]);

/**
 * Asks the app for the track's link once more and reads only the answer, never the sound. A refusal means the track is
 * gone. No answer, a server fault, or a link given while the file still won't load all count as the connection. The
 * link itself is never followed: "manual" leaves the storage redirect alone.
 */
export async function whyNotPlaying(url: string, ask: typeof fetch = fetch): Promise<PlayerFault> {
  try {
    const res = await ask(url, { headers: { Range: "bytes=0-0" }, redirect: "manual", cache: "no-store", signal: AbortSignal.timeout(ASK_MS) });
    void res.body?.cancel().catch(() => {});
    return REFUSED.has(res.status) ? "gone" : "connection";
  } catch {
    return "connection";
  }
}
