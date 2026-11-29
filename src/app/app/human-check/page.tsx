import type { Metadata } from "next";
import { botCheckKey } from "@/lib/turnstile";
import { HumanCheck } from "./HumanCheck";

/**
 * The human check the FloorTest app opens in a sheet when sign-in asks for one (board #65). Only the bot check: no
 * sign-in, no cookies, nothing optional. The app takes the solved token through its message handler and signs in
 * again with it; the token never goes in an address. Linked from nowhere, not indexed, not cached.
 */
export const metadata: Metadata = { title: "Confirm you're human · FloorTest", robots: { index: false, follow: false } };

export default async function Page() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center px-4 py-10 text-center">
      <HumanCheck siteKey={await botCheckKey()} />
    </main>
  );
}
