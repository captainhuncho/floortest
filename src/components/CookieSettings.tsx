import { COOKIE_SETTINGS_HASH } from "@/lib/consent";

/**
 * "Cookie settings", at the foot of every public page as the Cookie Policy says: it forgets the choice and the banner
 * asks again (ConsentBanner listens for the link). 44px tall, so it's easy to tap. The ops host has no banner, so the
 * link is hidden there (globals.css).
 */
export function CookieSettings({ className = "" }: { className?: string }) {
  return (
    <a href={COOKIE_SETTINGS_HASH} className={`inline-flex min-h-11 items-center hover:text-bone ${className}`}>
      Cookie settings
    </a>
  );
}
