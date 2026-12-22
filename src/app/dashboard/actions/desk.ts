"use server";

/** Around the desk: feedback, onboarding, the Send page lookup, notifications, search and pausing the link. */
import { markBell } from "@/lib/notifications";
import { revalidatePath } from "next/cache";
import { receiverLookup, type ReceiverLookup } from "@/lib/receiver-lookup";
import { sentBy } from "@/lib/sent";
import { receiptPath } from "@/lib/receipt-token";
import { hashToken } from "@/lib/token-hash";
import { switchOn } from "@/lib/switches";
import { currentSessionHash, viewingAs, requirePerson, requireUser, requireRole } from "@/lib/auth";
import { now, q } from "@/lib/db";
import { audit } from "@/lib/audit";
import { closeFeedbackAskFor, fileFeedback, markFeedbackAsked } from "@/lib/feedback";
import { pauseDesk, pauseUntil, resumeDesk } from "@/lib/link-pause";
import { done } from "./common";
import { markTourSeenFor } from "@/lib/tour-seen";
import { dismissNoticeFor } from "@/lib/site-notices";
import { noteLinkShared } from "@/lib/getting-started";
import { searchDesk, type SearchHit } from "@/lib/search";
import { allow } from "@/lib/ratelimit";

const PREVIEWS_AN_HOUR = 600;
const HOUR = 3_600_000;

/** A receipt alone never enables playback. No receiver audio, events or decision fields. */
export async function canPreviewOriginal(scope: string, href: string): Promise<boolean> {
  const user = await requireRole("owner");
  const session = await currentSessionHash();
  if (!session || scope !== hashToken(`sent-original:${session}`) || user.id !== user.actor_id ||
      !user.email_verified_at || await viewingAs() || !(await switchOn("send_music", user))) return false;
  if (typeof href !== "string" || !href.startsWith("/receipt/") || href.length > 110) return false;
  if (!(await allow("sent_original_preview", String(user.id), PREVIEWS_AN_HOUR, HOUR))) return false;
  return (await sentBy(user)).some((row) => receiptPath(row) === href);
}

/** Beta feedback, signed by the person who sent it (src/lib/feedback.ts). */
export async function sendFeedback(kind: string, message: string, path: string, fromAsk = false, viewport?: number) {
  const u = await requireUser();
  await fileFeedback(u, kind, message, path, viewport);
  if (fromAsk) await markFeedbackAsked(u.actor_id);
}

/** "Not now" (asks once more after 10 decisions) or "Don't ask again" on the feedback ask (lib/feedback-ask). */
export async function closeFeedbackAsk(choice: "later" | "never" = "never") {
  const u = await requireUser();
  await closeFeedbackAskFor(u.actor_id, choice === "later" ? "later" : "never");
}

export async function dismissOnboarding() {
  const u = await requireRole("admin");
  await q.run("UPDATE users SET onboarding_dismissed_at = ? WHERE id = ?", now(), u.id);
  done();
}

/** Closes an Ops notice for the signed-in person (their own row, never the desk's); it isn't rendered for them again. */
export async function dismissNotice(noticeId: number) {
  // requirePerson: the person, not a team desk; in an admin's view it redirects first.
  const me = await requirePerson();
  return dismissNoticeFor(me.id, Number(noticeId));
}

/** The person copied or shared their link or a share card: Getting started's "Share your link" ticks itself off. */
export async function markLinkShared() {
  // requirePerson: the signed-in person's own row; in an admin's view it redirects first.
  const me = await requirePerson();
  await noteLinkShared(me.id);
}

/** The first-visit tour was closed or finished: it never opens by itself again for this person (their own row, not the
 * desk's, so each teammate gets it once). How FloorTest works replays it any time. */
export async function markTourSeen() {
  // requirePerson: the signed-in person, never the team desk they're working on; in an admin's view it redirects first.
  const me = await requirePerson();
  await markTourSeenFor(me.id);
}

export type { ReceiverLookup } from "@/lib/receiver-lookup";

/** Send-page lookups per person per hour, the same as the app route. */
const LOOKUPS_PER_HOUR = 300;
const HOUR_MS = 3_600_000;

/** Who is floortest.../<handle>? Used by the Send page as you type. */
export async function lookupReceiver(raw: string): Promise<ReceiverLookup> {
  const u = await requireUser();
  // The same budget as the app's /api/v1/receivers/[handle]: plenty for typing, not for walking every handle.
  if (!(await allow("send_lookup", String(u.actor_id), LOOKUPS_PER_HOUR, HOUR_MS))) return { found: false, reason: "Too many lookups. Try again shortly." };
  return receiverLookup(u, raw);
}

export async function markNotificationsRead() {
  const u = await requireUser();
  await markBell(u);
  done();
}

export type { SearchHit } from "@/lib/search";

/** Searches per person per window before quickSearch answers nothing (typing at full speed is about 7 a second after the debounce). */
const SEARCH_LIMIT = 30;
const SEARCH_WINDOW_MS = 10_000;

/**
 * Type-ahead for the search dialog: a few tracks and contacts that match the query or come close (typos). Over the
 * per-person limit, or if the search fails (the 2 s timeout), it answers no results; the error goes to the server log
 * without the search words.
 */
export async function quickSearch(query: string): Promise<SearchHit[]> {
  const u = await requireUser();
  if (!(await allow("quick_search", String(u.actor_id), SEARCH_LIMIT, SEARCH_WINDOW_MS))) return [];
  try {
    return await searchDesk(u, query);
  } catch (e) {
    console.error("[search] quickSearch failed", u.actor_id, e instanceof Error ? e.message : "unknown error");
    return [];
  }
}

export async function pauseLink(form: FormData) {
  const u = await requireRole("admin");
  // "Until 12 Oct" means back on the morning of the 12th, receiver's local time (src/lib/link-pause.ts).
  const message = await pauseDesk(u.id, String(form.get("message") || ""), pauseUntil(String(form.get("until") || ""), Number(form.get("tz") || 0)));
  await audit(u.id, "link_paused", message);
  done();
  revalidatePath(`/${u.handle}`);
}

export async function resumeLink() {
  const u = await requireRole("admin");
  await resumeDesk(u.id);
  await audit(u.id, "link_resumed");
  done();
  revalidatePath(`/${u.handle}`);
}
