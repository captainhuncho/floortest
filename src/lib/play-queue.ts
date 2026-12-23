/**
 * What the player plays next, as the Review Queue keeps it up to date. Only tracks the Queue handed over (`fromQueue`
 * names the tab they were listed on) are ever taken out or put back: a list from Prepare, Contacts or a callout's page
 * plays on as it was started. Each returns the same list when nothing changes.
 */
type Item = { id: number; fromQueue?: string };

/** Takes tracks out of the list. The loaded one always stays: without it, Next and running on would both stop. */
export function leaveOut<T extends Item>(list: T[], ids: number[], loaded: number): T[] {
  const rest = list.filter((t) => !t.fromQueue || t.id === loaded || !ids.includes(t.id));
  return rest.length === list.length ? list : rest;
}

/** Puts a track back in its place in `order`, the ids as the Queue lists them now. Only into a list from the same tab. */
export function bringBack<T extends Item>(list: T[], track: T, order: number[]): T[] {
  if (list.some((t) => t.id === track.id) || !list.some((t) => t.fromQueue && t.fromQueue === track.fromQueue)) return list;
  const place = order.indexOf(track.id);
  const at = list.findIndex((t) => order.indexOf(t.id) > place);
  return at < 0 ? [...list, track] : [...list.slice(0, at), track, ...list.slice(at)];
}
