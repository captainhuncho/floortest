import { currentSessionHash, requireRole } from "@/lib/auth";
import { q, now } from "@/lib/db";
import { listSessions } from "@/lib/sessions";
import { EmailForm } from "../EmailForm";
import { SecurityForm } from "../SecurityForm";
import { TwoFactor } from "../TwoFactor";
import { Passkeys } from "../Passkeys";
import { listPasskeys, MAX_PASSKEYS } from "@/lib/passkeys";
import { GoogleSignIn } from "../GoogleSignIn";
import { isPreview } from "@/lib/env";
import { googleConfig } from "@/lib/google-auth";
import { inApp } from "@/lib/in-app";
import { PageTitle, Section } from "../Section";

export const metadata = { title: "Security — FloorTest" };

export default async function Security({ searchParams }: { searchParams: Promise<{ google?: string }> }) {
  const user = await requireRole("owner");
  const sp = await searchParams;
  // Google sign-in stays on the website until the app offers Sign in with Apple too (App Review 4.8; owner, 21 Nov).
  const google = !!googleConfig() && !isPreview && !(await inApp());
  // When the person linked Google: the session's user row doesn't carry it, so read it here, for their own row only
  // (the same id disconnectGoogle acts on; the page is owner-only, so that's always the person's own account).
  const linkedAt = google ? (await q.get<{ at: number | null }>("SELECT google_linked_at AS at FROM users WHERE id = ?", user.actor_id))?.at : null;
  // Every device signed in to this account, for the list under Password and devices.
  const when = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: user.tz || "UTC" });
  const devices = (await listSessions(user.id, await currentSessionHash())).map((s) => ({
    id: s.id,
    device: s.device,
    app: s.kind === "app",
    current: s.current,
    signedIn: when.format(s.createdAt),
    lastUsed: s.lastSeenAt ? when.format(s.lastSeenAt) : null,
  }));
  const day = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: user.tz || "UTC" });
  const keys = (await listPasskeys(user.id)).map((k) => ({
    id: Number(k.id),
    name: k.name,
    added: day.format(Number(k.created_at)),
    lastUsed: k.last_used_at ? when.format(Number(k.last_used_at)) : null,
    synced: !!k.backed_up,
  }));
  const pendingEmail = (await q.get<{ e: string | null }>("SELECT pending_email AS e FROM users WHERE id = ? AND pending_email_at > ?", user.id, now() - 48 * 3_600_000))?.e ?? null;
  return (
    <>
      <PageTitle title="Security" sub="How you sign in, and keeping your account yours." />
      <Section id="email-h" icon="mail" title="Email">
        <EmailForm email={user.email} pending={pendingEmail} twoFactor={!!user.totp_enabled_at} />
      </Section>
      <Section id="security-h" icon="lock" title="Password and devices" sub="Changing your password signs out every other device and emails you a notice.">
        <SecurityForm devices={devices} context={[user.name, user.email, user.handle]} twoFactor={!!user.totp_enabled_at} />
      </Section>
      <Section id="passkeys-h" icon="user" title="Passkeys">
        <Passkeys keys={keys} twoFactor={!!user.totp_enabled_at} max={MAX_PASSKEYS} />
      </Section>
      <Section id="twofactor-h" icon="shield" title="Two-step sign-in">
        <TwoFactor enabled={!!user.totp_enabled_at} alerts={!!user.signin_alerts} />
      </Section>
      {google && (
        <Section id="google-h" icon="link" title="Google sign-in">
          <GoogleSignIn
            connectedAt={linkedAt ? new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: user.tz || "UTC" }).format(Number(linkedAt)) : null}
            note={sp.google}
            twoFactor={!!user.totp_enabled_at}
          />
        </Section>
      )}
    </>
  );
}
