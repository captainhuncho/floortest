import "server-only";
import { q } from "./db";

/** A desk's saved replies (quick replies), at most 10, stored as a JSON list on the desk's row. Bad data reads as none. */
export async function templatesOf(deskId: number): Promise<string[]> {
  const row = await q.get<{ t: string }>("SELECT reply_templates AS t FROM users WHERE id = ?", deskId);
  try {
    const list = JSON.parse(row?.t || "[]");
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === "string").slice(0, 10) : [];
  } catch {
    return [];
  }
}
