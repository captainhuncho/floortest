import "server-only";
import { coverUrl } from "@/lib/cover-url";
import { appDesk, appPerson } from "@/lib/app-desk";
import { fail, unauthorized } from "@/lib/api-v1";
import { q, type User } from "@/lib/db";
import { prefsFor } from "@/lib/notify";
import { allow } from "@/lib/ratelimit";
import { readLinks } from "@/lib/socials";

/**
 * The app's Settings (board #212; contract cleared by Safety, 29 Nov): the signed-in person's own account only, the
 * desk id from the session, named fields out. One fixed 400 per route that never repeats what was sent.
 */
export const CHECK_SETTINGS = "Check your settings and try again.";
const HOUR = 3_600_000;

/** The person behind the request, or the answer to send: 401 signed out, 403 Terms, 429 over this route's hourly cap. */
export async function settingsUser(req: Request, bucket: string, perHour: number): Promise<User | Response> {
  // The person's own settings: a desk header is ignored, so these never act on a team account.
  return limited(await appPerson(req), bucket, perHour);
}

/** Settings of the desk being worked on (its link, pause, receiving): owner or A&R / Admin, as on the website. */
export async function deskSettingsUser(req: Request, bucket: string, perHour: number): Promise<User | Response> {
  return limited(await appDesk(req, "admin"), bucket, perHour);
}

async function limited(u: User | null | Response, bucket: string, perHour: number): Promise<User | Response> {
  if (u instanceof Response) return u;
  if (!u) return unauthorized();
  if (!(await allow(bucket, `${u.id}:${u.actor_id}`, perHour, HOUR))) return fail("Too many tries. Try again shortly.", 429);
  return u;
}

export const profileView = (u: Pick<User, "first_name" | "last_name" | "name" | "handle" | "kind" | "kind_note" | "role_line" | "page_style" | "links" | "identity_status" | "cover_key">) => ({
  firstName: u.first_name ?? "",
  lastName: u.last_name ?? "",
  name: u.name,
  handle: u.handle,
  kind: u.kind ?? null,
  kindNote: u.kind_note ?? "",
  roleLine: u.role_line ?? "",
  pageStyle: u.page_style === "stage" ? "stage" : "classic",
  links: readLinks(u.links).map((l) => ({ platform: l.platform, url: l.url })),
  verified: u.identity_status === "verified",
  /** The cover photo on the person's link (owner, 29 Nov: the profile image is the cover). */
  imageUrl: coverUrl(u.handle, u.cover_key),
});

export async function alertsView(userId: number) {
  const p = await prefsFor(userId);
  return {
    mode: p.notify_submissions === "instant" || p.notify_submissions === "off" ? p.notify_submissions : "digest",
    digestHour: p.digest_hour ?? 9,
    quietStart: p.quiet_start,
    quietEnd: p.quiet_end,
    tz: p.tz,
    alerts: Boolean(p.notify_alerts),
    product: Boolean(p.notify_product),
    marketing: Boolean(p.notify_marketing),
    email: p.email,
  };
}

/** Receiving and pause facts. Blocked senders show name and date only, never their email (Safety Q1). */
export async function receivingView(userId: number) {
  const r = (await q.get<{ reroute_closed: number; paused_at: number | null; pause_until: number | null; pause_message: string }>(
    "SELECT reroute_closed, paused_at, pause_until, pause_message FROM users WHERE id = ?",
    userId,
  ))!;
  const blocked = await q.all<{ id: number; name: string; blocked_at: number }>(
    "SELECT id, name, blocked_at FROM senders WHERE user_id = ? AND blocked_at IS NOT NULL ORDER BY blocked_at DESC LIMIT 500",
    userId,
  );
  return {
    rerouteClosed: Boolean(r.reroute_closed),
    paused: r.paused_at !== null,
    pauseUntil: r.pause_until === null ? null : Number(r.pause_until),
    pauseMessage: r.pause_message ?? "",
    blocked: blocked.map((s) => ({ id: Number(s.id), name: s.name, blockedAt: Number(s.blocked_at) })),
  };
}

/** Strict readers: undefined when the key is absent, null when it's present but wrong. */
export const str = (v: unknown, max: number) => (v === undefined ? undefined : typeof v === "string" && v.length <= max * 4 ? v : null);
export const bool = (v: unknown) => (v === undefined ? undefined : typeof v === "boolean" ? v : null);
export const hourOf = (v: unknown) => (v === undefined ? undefined : v === null ? null : Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 23 ? (v as number) : false);
