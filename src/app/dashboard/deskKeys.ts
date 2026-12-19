import { placesFor } from "./places";

export const SEARCH = "/dashboard/search";
export const SETTINGS = "/dashboard/settings";

/**
 * Where a ⌘ (Ctrl) key leads: ⌘1 to ⌘5 the menu's places, ⌘K or ⌘F Search, ⌘, Settings. Null for anything else, so the
 * browser keeps its own keys.
 */
export function deskKeyTarget(e: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">, canSend: boolean): string | null {
  if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return null;
  const key = e.key.toLowerCase();
  if (key === "k" || key === "f") return SEARCH;
  if (key === ",") return SETTINGS;
  return /^[1-5]$/.test(key) ? (placesFor(canSend)[Number(key) - 1]?.href ?? null) : null;
}
