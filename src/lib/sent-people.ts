import type { User } from "./db";

// Recipient history belongs to the person who sent the music, never a shared desk.
export function personalHistory(user: Pick<User, "id" | "actor_id" | "role" | "email_verified_at">, viewing: boolean) {
  return !viewing && user.role === "owner" && user.id === user.actor_id && !!user.email_verified_at;
}

type Send = { handle: string; receiver: string; created_at: number; id: number };

export function recipients<T extends Send>(rows: readonly T[]) {
  const byHandle = new Map<string, { handle: string; name: string; tracks: T[] }>();
  for (const row of [...rows].sort((a, b) => b.created_at - a.created_at || b.id - a.id)) {
    const group = byHandle.get(row.handle) ?? { handle: row.handle, name: row.receiver, tracks: [] as T[] };
    group.tracks.push(row);
    byHandle.set(row.handle, group);
  }
  return byHandle;
}
