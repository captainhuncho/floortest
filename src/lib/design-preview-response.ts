import { NextResponse } from "next/server";
import snapshot from "./design-preview.json";

// One self-contained document. The sandbox gives it an opaque origin. It
// cannot use app cookies, live storage, form submissions or API requests.
export function designPreview(nonce: string) {
  const html = snapshot.html
    .replace("<script>", `<script nonce="${nonce}">`)
    .replace("?h0:'admin'", "?h0:'floor'");
  return new NextResponse(html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": [
        "sandbox allow-scripts", "default-src 'none'", `script-src 'nonce-${nonce}'`,
        "style-src 'unsafe-inline'", "img-src data: blob:", "font-src data:", "media-src data: blob:",
        "connect-src 'none'", "frame-ancestors 'none'", "base-uri 'none'", "form-action 'none'",
      ].join("; "),
      "Cache-Control": "private, no-store",
      "Referrer-Policy": "no-referrer",
      "X-Robots-Tag": "noindex, nofollow",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
