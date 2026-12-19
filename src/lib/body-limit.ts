/**
 * What a dropped connection reads as: never valid JSON, so readJsonObject answers null for it, as for any other bad body.
 * body() (api-v1.ts) answers {} for both, so a route that acts on an empty body must use readJsonObject.
 */
const DROPPED = "(connection dropped)";

/**
 * A request body as text, or null when it's over `max` bytes. A Content-Length over the limit is refused before
 * anything is read, and a body without one (or one that lies) stops being read once it passes the limit, so an
 * open endpoint never holds more than `max` in memory for one request. A connection that drops halfway reads as
 * DROPPED, never as "" or the part that arrived.
 */
export async function readLimited(req: Request, max: number): Promise<string | null> {
  const declared = Number(req.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > max) return null;
  if (!req.body) return "";
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const part = await reader.read().catch(() => null);
    if (!part) return DROPPED;
    const { done, value } = part;
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/** The most a public JSON form (a send, an upload start, a code request) may post: far above any real one. */
export const PUBLIC_JSON_MAX = 32 * 1024;
