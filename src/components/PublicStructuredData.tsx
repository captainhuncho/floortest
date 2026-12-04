import { headers } from "next/headers";
import { env, isPreview } from "@/lib/env";
import { cspNonce, jsonLd, publicSiteJsonLd, showPublicJsonLd } from "@/lib/seo";

/** Site-level facts belong to the homepage, which the ops host never serves. */
export async function PublicStructuredData() {
  const request = await headers();
  const nonce = cspNonce(request.get("content-security-policy"));
  if (!nonce || !showPublicJsonLd(request.get("host"), env.appUrl, isPreview, process.env.NODE_ENV === "production")) return null;
  return publicSiteJsonLd(env.appUrl).map((data, i) => (
    <script key={i} type="application/ld+json" nonce={nonce} dangerouslySetInnerHTML={{ __html: jsonLd(data) }} />
  ));
}
