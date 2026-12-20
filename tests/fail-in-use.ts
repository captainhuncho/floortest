import { DROPPED } from "./fail-once";

/** Runs `run` while the check for files in use (src/lib/deletion.ts) fails as a dropped database connection would. */
export async function whileInUseCheckFails<T>(run: () => Promise<T>): Promise<T> {
  const { q } = await import("../src/lib/db");
  const { all } = q;
  q.all = (async (...args: never[]) => {
    if (/FROM tracks WHERE file_key IN/.test(args[0])) throw new Error(DROPPED);
    return (all as (...a: never[]) => unknown).apply(q, args);
  }) as never;
  try {
    return await run();
  } finally {
    q.all = all;
  }
}
