/**
 * The Queue's hero card (direction D, owner 20 Nov): a sideways drag decides the track. Right is Keep, left is
 * Not for me. The numbers live here so the card, its stamp and the tests agree.
 */

export type SwipeDecision = "kept" | "passed";

/** How far the card must travel before letting go decides the track. */
export const SWIPE_LINE = 90;
/** Movement under this is still a tap (or the start of a scroll), never a drag. */
export const SWIPE_SLOP = 12;
/** A quick flick decides before the line: at least this far, at this speed (px per ms). */
const FLICK_MIN = 30;
const FLICK_SPEED = 0.5;
/** The most the card tilts while it follows the pointer, in degrees. */
export const SWIPE_TILT = 3;

/**
 * What the first real movement of a press means: "drag" once it is clearly sideways, "scroll" once it is clearly up
 * or down (the browser keeps the page scroll and pull to refresh), "wait" while it could still be either.
 */
export function swipeIntent(dx: number, dy: number): "drag" | "scroll" | "wait" {
  if (Math.abs(dy) > SWIPE_SLOP && Math.abs(dy) > Math.abs(dx)) return "scroll";
  if (Math.abs(dx) > SWIPE_SLOP) return "drag";
  return "wait";
}

/** What letting go decides: past the line, or a quick flick, in that direction; anything less springs back. */
export function swipeOutcome(dx: number, elapsedMs: number): SwipeDecision | null {
  const far = Math.abs(dx) >= SWIPE_LINE;
  const flick = Math.abs(dx) > FLICK_MIN && Math.abs(dx) / Math.max(elapsedMs, 1) > FLICK_SPEED;
  if (!far && !flick) return null;
  return dx > 0 ? "kept" : "passed";
}

/** How much of the way to the line the card is, 0 to 1: the stamp fades in with it. */
export function swipeProgress(dx: number): number {
  return Math.min(1, Math.abs(dx) / SWIPE_LINE);
}

/** The card's tilt for a given travel: grows with the drag and stops at SWIPE_TILT. */
export function swipeTilt(dx: number): number {
  return Math.max(-SWIPE_TILT, Math.min(SWIPE_TILT, dx / 40));
}
