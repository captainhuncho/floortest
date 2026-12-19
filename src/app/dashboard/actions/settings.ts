"use server";

/** Settings: alerts, profile and public page, plans and checkout, identity, email change, theme and deleting the account. */
import { cleanLines, cleanText } from "@/lib/clean-text";
import { revalidatePath } from "next/cache";
import { codeStepUp, stepUp } from "@/lib/step-up";
import { allow } from "@/lib/ratelimit";
import { sendMail } from "@/lib/mail";
import { LINK_FIELD_CHARS, requestLink } from "@/lib/socials";
import { isAccountType, TOOL_IDS, toolOverrides, type Tool } from "@/lib/account-types";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { destroySession, requireOwnAccount, requireRole, requireUser } from "@/lib/auth";
import { env } from "@/lib/env";
import { requestDeletion } from "@/lib/account-deletion";
import { cancelEmailChange, changeHandle, requestEmailChange, resetVerified } from "@/lib/accounts";
import { capacity } from "@/lib/desk";
import { asPerson, now, q } from "@/lib/db";
import { readProfileLinks, saveAlerts, saveProfile, savePublicPage, setReroute } from "@/lib/settings-save";
import { sendDigest } from "@/lib/notify";
import { offeredPlan, planOf } from "@/lib/plan-store";
import { switchOn } from "@/lib/switches";
import { audit } from "@/lib/audit";
import { cleanProfileLink, IDENTITY_HOSTS, newIdentityCode } from "@/lib/identity";
import { done } from "./common";
import { REQUEST_KINDS, VOLUMES, pendingRequest, type RequestKind } from "@/lib/plan-requests";
import { newEmail } from "@/lib/email-normal";
import { DELETE_PHRASE, deletePhraseOk } from "@/lib/delete-phrase";
import { NOTICE_KINDS, readChoices, saveChoices } from "@/lib/notification-prefs";

const NOTICE_KINDS_PER_HOUR = 30;

export async function updateNotifications(_: SettingsState, form: FormData): Promise<SettingsState> {
  const u = await requireRole("owner");
  const mode = String(form.get("notify_submissions"));
  const hour = (k: string) => {
    const v = form.get(k);
    if (v === null || v === "") return null;
    const n = Number(v);
    return Number.isInteger(n) && n >= 0 && n <= 23 ? n : null;
  };
  let tz = String(form.get("tz") || "UTC").slice(0, 64);
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz });
  } catch {
    tz = "UTC";
  }
  const quiet = form.get("quiet") === "on";
  // As the person (B8): only the owner's own row, only these columns (src/lib/settings-save.ts).
  const problem = await saveAlerts(u.actor_id, u.id, {
    mode: mode === "instant" || mode === "off" ? mode : "digest",
    digestHour: hour("digest_hour") ?? 9,
    quietStart: quiet ? hour("quiet_start") : null,
    quietEnd: quiet ? hour("quiet_end") : null,
    alerts: form.get("notify_alerts") === "on",
    product: form.get("notify_product") === "on",
    marketing: form.get("notify_marketing") === "on",
    tz,
  });
  if (problem) return { error: problem };
  await audit(u.id, "notifications_updated");
  done();
  return { ok: true };
}

/**
 * A choice per kind of notification (board #434): form fields kind_<kind> set to in_app, email or off. Any member may
 * set their own; each person's choices are their own, also on a team desk. An unknown choice saves nothing.
 */
export async function updateNoticeKinds(_: SettingsState, form: FormData): Promise<SettingsState> {
  const u = await requireUser();
  const raw = Object.fromEntries(NOTICE_KINDS.flatMap((k) => (form.has(`kind_${k}`) ? [[k, String(form.get(`kind_${k}`))]] : [])));
  const kinds = readChoices(raw);
  if (!kinds) return { error: "Check your choices and try again." };
  // 30 saves an hour per person, as the app's settings API.
  if (!(await allow("notice_kinds", String(u.actor_id), NOTICE_KINDS_PER_HOUR, 3_600_000))) return { error: "Too many changes. Try again in an hour." };
  if (Object.keys(kinds).length) await saveChoices(u.actor_id, kinds);
  await audit(u.id, "notifications_updated");
  done();
  return { ok: true };
}

/** Sends the digest immediately, whatever the schedule. Handy for checking what it looks like. */
export async function sendDigestNow(): Promise<number> {
  const u = await requireRole("owner");
  const n = await sendDigest(u.id);
  await audit(u.id, "digest_sent", `${n} track${n === 1 ? "" : "s"}`);
  done();
  return n;
}

export type SettingsState = { ok?: boolean; error?: string } | undefined;

export async function updateSettings(_: SettingsState, form: FormData): Promise<SettingsState> {
  const u = await requireRole("owner");
  const handle = String(form.get("handle") || "").trim().toLowerCase();
  const name = cleanText(form.get("name"), 80) || handle;
  const firstName = cleanText(form.get("first_name"), 60);
  const lastName = cleanText(form.get("last_name"), 60);
  if (!firstName || !lastName) return { error: "Add your first name and surname." };
  // The link name stays the app's on purpose: it checks and frees names across everyone (handle_history, protected and
  // released names), which the person's rules can't see.
  const problem = await changeHandle(u.id, handle);
  if (problem) return { error: problem };
  const picked = form.get("kind");
  const kind = isAccountType(picked) ? picked : u.kind;
  const kindNote = cleanText(form.get("kind_note") ?? u.kind_note ?? "", 80);
  // Tools: "on" / "off" from the form; stored only where they differ from the type's defaults.
  const chosen: Partial<Record<Tool, boolean>> = {};
  for (const t of TOOL_IDS) {
    const v = form.get(`tool_${t}`);
    if (v === "on" || v === "off") chosen[t] = v === "on";
  }
  const tools = TOOL_IDS.some((t) => t in chosen) ? toolOverrides(kind, chosen) : u.tools;
  // As the person (B8): only their own row, only these columns (src/lib/settings-save.ts).
  const unsaved = await saveProfile(u.actor_id, u.id, { name, firstName, lastName, kind, kindNote, tools });
  if (unsaved) return { error: unsaved };
  // Against the saved name as it would be saved today, so an old name with a double space isn't a new name.
  const renamed = name !== (cleanText(u.name, 80) || u.handle);
  // Clearing the Verified mark writes identity columns, which are never the person's to write: the app does it.
  if (renamed) await resetVerified(q, u.id);
  if (renamed || handle !== u.handle) await audit(u.id, "settings_updated", handle !== u.handle ? `link is now /${handle}` : name);
  done();
  return { ok: true };
}

export async function updatePublicPage(_: SettingsState, form: FormData): Promise<SettingsState> {
  const u = await requireRole("admin");
  const style = form.get("page_style") === "stage" ? "stage" : "classic";
  const role = String(form.get("role_line") || "");
  // One slot per profile: the platform picked, and its link.
  const links = readProfileLinks(form.getAll("platform").map(String), form.getAll("url").map(String));
  if ("error" in links) return { error: links.error };
  // One fixed statement on the desk owner's row (src/lib/settings-save.ts); only a different profile takes Verified away
  // (owner, 11 Nov: re-typing instagram.com/imssrecords as https://www.instagram.com/imssrecords/ removed a mark).
  await savePublicPage(u.id, u.links, { style, roleLine: role, links });
  await audit(u.id, "page_updated", style === "stage" ? "Stage style" : "Classic style");
  done();
  revalidatePath(`/${u.handle}`);
  return { ok: true };
}

/** Moving down (or sideways) a plan. Upgrades always go through checkout: see confirmBetaUpgrade. */
export async function setPlan(plan: string) {
  const u = await requireRole("owner");
  const next = await offeredPlan(plan);
  if (!next || next.price > (await planOf(u.plan)).price) return;
  const cap = await capacity(u);
  if (cap.used > next.limit + cap.bonus) return;
  await q.run("UPDATE users SET plan = ? WHERE id = ?", next.id, u.id);
  await audit(u.id, "plan_changed", next.name);
  done();
}

/**
 * Checkout during the beta: the beta discount makes the total $0.00, so confirming applies the plan
 * straight away (no card). Once the billing switch is on, upgrades need a real payment instead.
 */
export async function confirmBetaUpgrade(plan: string, form: FormData) {
  const u = await requireRole("owner");
  const next = await offeredPlan(plan);
  if (!next || next.price <= (await planOf(u.plan)).price) redirect("/dashboard/plans");
  if (await switchOn("billing")) redirect(`/dashboard/checkout?plan=${next.id}`);
  // During the beta, bigger plans are given on request (see requestPlan), never picked straight from checkout.
  void form;
  redirect((await switchOn("plan_requests", u)) ? `/dashboard/plans/request?plan=${next.id}` : "/dashboard/plans");
}

/** Gives the account its bio code (created once, reused so it doesn't change under them). */
export async function identityCode(): Promise<string> {
  const u = await requireRole("owner");
  const row = await q.get<{ c: string | null }>("SELECT identity_code AS c FROM users WHERE id = ?", u.id);
  if (row?.c) return row.c;
  const code = newIdentityCode();
  await q.run("UPDATE users SET identity_code = COALESCE(identity_code, ?) WHERE id = ?", code, u.id);
  return (await q.get<{ c: string }>("SELECT identity_code AS c FROM users WHERE id = ?", u.id))!.c;
}

export async function submitIdentity(_: SettingsState, form: FormData): Promise<SettingsState> {
  const u = await requireRole("owner");
  if (u.identity_status === "verified") return { ok: true };
  const links = [...new Set(form.getAll("link").map((l) => cleanProfileLink(String(l))).filter((l): l is string => !!l))].slice(0, 5);
  if (!links.length) return { error: "Add at least one profile link." };
  const bad = links.find((l) => !IDENTITY_HOSTS.some((h) => new URL(l).host === h || new URL(l).host.endsWith(`.${h}`)));
  if (bad) return { error: `${new URL(bad).host} isn't one we can check. Use Instagram, SoundCloud, Resident Advisor, Spotify, Bandcamp, Mixcloud, TikTok, X, YouTube or Beatport.` };
  await identityCode();
  await q.run(
    "UPDATE users SET identity_status = 'pending', identity_links = ?, identity_note = '', identity_submitted_at = ? WHERE id = ?",
    JSON.stringify(links),
    now(),
    u.id,
  );
  await audit(u.id, "identity_submitted", links.map((l) => new URL(l).host).join(", "));
  done();
  return { ok: true };
}

/**
 * Deletes the account (owner, 15 Nov): DELETE FLOORTEST typed and the two-step code when it's on (no password, owner,
 * 18 Nov) first, then it is switched off at once and every
 * session ends; it is purged after 14 days unless the owner signs in and restores it (lib/account-deletion.ts).
 */
export async function deleteAccount(_: SettingsState, form: FormData): Promise<SettingsState> {
  // Works before the Terms tick too (owner, 15 Nov), from the accept page.
  const u = await requireOwnAccount();
  // The typed phrase first: checked here, not only by the button (owner, 18 Nov).
  if (!deletePhraseOk(form.get("confirm"))) return { error: `Type ${DELETE_PHRASE} to confirm. Nothing has been deleted.` };
  // No password (owner, 18 Nov); the two-step code still when it's on.
  const problem = await codeStepUp(u.id, String(form.get("code") || ""));
  if (problem) return { error: problem };
  await requestDeletion(u.id);
  await destroySession();
  redirect("/?deleted=pending");
}

/** Starts an email change from Settings. Needs the password; the new address must confirm before it takes effect. */
export async function changeMyEmail(_: SettingsState, form: FormData): Promise<SettingsState> {
  const u = await requireRole("owner");
  const denied = await stepUp(u.id, String(form.get("password") || ""), String(form.get("code") || ""));
  if (denied) return { error: denied };
  const email = newEmail(form.get("email"));
  if (!email) return { error: "Enter a valid email address." };
  // Each change emails the new address: limited, so this can't be used to flood someone's inbox.
  if (!(await allow("email_change_to", email, 3, 24 * 3_600_000))) return { error: "Too many confirmation emails to that address today. Try again tomorrow." };
  const problem = await requestEmailChange(u.id, email, "user");
  if (problem) return { error: problem };
  await audit(u.id, "settings_updated", "started an email change");
  done();
  return { ok: true };
}

export async function cancelMyEmailChange() {
  const u = await requireRole("owner");
  await cancelEmailChange(u.id);
  done();
}

/** Day, Night or System for the signed-in app. A cookie, so every page renders in it from the first byte. */
export async function setTheme(theme: string) {
  if (!["night", "day", "system"].includes(theme)) return;
  (await cookies()).set("ft_theme", theme, { path: "/", maxAge: 365 * 86_400, sameSite: "lax", secure: process.env.NODE_ENV === "production" });
  revalidatePath("/", "layout");
}

/**
 * During the beta: ask for Pro or Team. Ops checks who the person is (artist, label, distributor…) and approves the
 * plan that fits. One open request at a time; a new one replaces the old.
 */
export async function requestPlan(form: FormData) {
  const u = await requireRole("owner");
  if ((await switchOn("billing")) || !(await switchOn("plan_requests", u))) redirect("/dashboard/plans");
  const next = await offeredPlan(String(form.get("plan") || ""));
  if (!next || next.price <= (await planOf(u.plan)).price) redirect("/dashboard/plans");
  if (!(await allow("plan_request", String(u.id), 5, 86_400_000))) redirect(`/dashboard/plans/request?plan=${next.id}&error=limit`);
  const kind = String(form.get("kind") || "") as RequestKind;
  if (!(kind in REQUEST_KINDS)) redirect(`/dashboard/plans/request?plan=${next.id}&error=kind`);
  const org = cleanText(form.get("org"), 120);
  // Shown to ops as a link: https only, never javascript: or data:; over the limit as saved is refused, never cut
  // (a cut link can open another page, as profile links, PR 514). src/lib/socials.ts requestLink.
  const asked = requestLink(String(form.get("link") || "").slice(0, LINK_FIELD_CHARS));
  if ("error" in asked) redirect(`/dashboard/plans/request?plan=${next.id}&error=${asked.error}`);
  const link = asked.link;
  const volume = (VOLUMES as readonly string[]).includes(String(form.get("volume"))) ? String(form.get("volume")) : "";
  const note = cleanLines(form.get("note"), 1000);
  // As the person (B8, migration 0133): the database lets them withdraw and file only their own desk's request, and only
  // as a waiting one; deciding it stays ops'.
  // One transaction, so a double submit can't leave two waiting or fail halfway; the database stamps created_at (0137).
  try {
    await asPerson(u.actor_id, () =>
      q.tx(async (db) => {
        await db.run("UPDATE plan_requests SET status = 'withdrawn' WHERE user_id = ? AND status = 'pending'", u.id);
        await db.run("INSERT INTO plan_requests (user_id, plan, kind, org, link, volume, note) VALUES (?,?,?,?,?,?,?)", u.id, next.id, kind, org, link, volume, note);
      }),
    );
  } catch (e) {
    // Two submits at the same moment: the other one is already waiting (plan_requests_one_pending), so this one is done.
    const err = e as { code?: string; constraint_name?: string; constraint?: string };
    if (err?.code === "23505" && (err.constraint_name ?? err.constraint) === "plan_requests_one_pending") redirect("/dashboard/plans?requested=1");
    throw e;
  }
  await audit(u.id, "plan_requested", next.name);
  // A heads-up to the super admins; the request waits in ops either way.
  for (const to of env.adminEmails)
    await sendMail({ userId: null, to, subject: `Plan request: @${u.handle} asked for ${next.name}`, body: `@${u.handle} (${REQUEST_KINDS[kind]}${org ? `, ${org}` : ""}) asked for ${next.name}.\n\nReview it in ops: ${env.opsUrl}/admin/plan-requests` }).catch(() => {});
  done();
  redirect("/dashboard/plans?requested=1");
}

/** Takes back an open plan request. */
export async function withdrawPlanRequest() {
  const u = await requireRole("owner");
  if (await pendingRequest(u.id, u.actor_id)) {
    await asPerson(u.actor_id, () => q.run("UPDATE plan_requests SET status = 'withdrawn' WHERE user_id = ? AND status = 'pending'", u.id));
    await audit(u.id, "plan_request_withdrawn", "");
  }
  done();
  redirect("/dashboard/plans");
}

/** Settings → Receiving: when a callout's closing date passes, move the link to the newest open collection (off by default). */
export async function setRerouteClosed(on: boolean) {
  const u = await requireRole("admin");
  // The app's on purpose, like updatePublicPage: an admin writes the desk owner's row (B8, Safety 5 Nov).
  await setReroute(u.id, on);
  await audit(u.id, "settings_updated", on ? "link moves to an open collection when a callout closes" : "link stays put when a callout closes");
  done();
}
