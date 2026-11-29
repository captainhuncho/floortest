/**
 * Lets the iPhone app use floortest.app passkeys (Associated Domains, webcredentials only). The app's entitlement names
 * webcredentials:floortest.app; iOS fetches this file from the apex to check the app is ours. No user data, no app links.
 * Served as JSON with no redirect and no extension, as Apple requires.
 */
export const dynamic = "force-static";

/** Team ID and bundle ID of the iPhone app (both public: they're in every signed copy of the app). */
export const AASA = { webcredentials: { apps: ["2TD2SFUJGR.app.floortest"] } } as const;

export function GET() {
  return Response.json(AASA, { headers: { "Cache-Control": "public, max-age=3600" } });
}
