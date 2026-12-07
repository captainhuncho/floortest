/** Public-site search metadata. Keep claims limited to product behavior confirmed in code and docs. */
export const PUBLIC_DESCRIPTION = "One permanent link to receive new music, listen, decide, reply and prepare what you will play.";
export const PRICING_DESCRIPTION = "See FloorTest plans for receiving music through one permanent link, reviewing tracks and preparing what you will play.";
export const TRUST_DESCRIPTION = "How FloorTest protects submitted music, handles sender receipts and keeps receiver decisions private.";

/** Escape HTML-significant characters so JSON cannot terminate its script element. */
export function jsonLd(data: object): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}

/** The proxy sets the request CSP header; use only its nonce for inline JSON-LD. */
export function cspNonce(policy: string | null): string | null {
  return policy?.match(/(?:^|[;\s])'nonce-([A-Za-z0-9+/=]+)'/)?.[1] ?? null;
}

export function publicSiteJsonLd(appUrl: string): object[] {
  return [
    { "@context": "https://schema.org", "@type": "Organization", name: "FloorTest", url: appUrl },
    { "@context": "https://schema.org", "@type": "WebSite", name: "FloorTest", url: appUrl, description: PUBLIC_DESCRIPTION },
  ];
}

export function showPublicJsonLd(host: string | null, appUrl: string, preview: boolean, production: boolean): boolean {
  return production && !preview && host?.toLowerCase() === new URL(appUrl).host.toLowerCase();
}
