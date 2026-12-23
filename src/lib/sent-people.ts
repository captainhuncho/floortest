import type { User } from "./db";

// Recipient history belongs to the person who sent the music, never a shared desk.
export function personalHistory(user: Pick<User, "id" | "actor_id" | "role" | "email_verified_at">, viewing: boolean) {
  return !viewing && user.role === "owner" && user.id === user.actor_id && !!user.email_verified_at;
}
