/** Each track's last answer, clear or Undo still on its way. Empty once they are all in. */
const last = new Map<number, Promise<unknown>>();

/**
 * Sends a save about one track's answer after the ones pressed before it on that track, wherever they were pressed (the
 * lists, the full review, the players), so the server ends on the last one. Nothing on its way: it goes at once. One
 * that fails doesn't stop the next. Several tracks answered together (Select, a whole folder) don't come through here.
 */
export function inTurn<T>(track: number, save: () => Promise<T>): Promise<T> {
  const before = last.get(track);
  const mine = before ? before.then(save) : save();
  const done = () => {
    if (last.get(track) === end) last.delete(track);
  };
  const end: Promise<void> = mine.then(done, done);
  last.set(track, end);
  return mine;
}
