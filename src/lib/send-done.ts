/**
 * The send form's finish step (refresh the dashboard, clear the draft, tell the page) runs once per send. The effect
 * that calls it re-runs whenever its inputs change, and on the dashboard `router.refresh()` itself hands the form a
 * new `account` object, so a plain `phase === "done"` check refreshed again on every refresh, without end (26 Nov:
 * about 67k requests from one open tab). The flag resets when the form leaves "done", so "send another" finishes once
 * again.
 */
export function sendDoneOnce(handled: { current: boolean }, phase: string): boolean {
  if (phase !== "done") {
    handled.current = false;
    return false;
  }
  if (handled.current) return false;
  handled.current = true;
  return true;
}
