# SEO work loop

Updated: 4 December 2026. This is the active checklist for this assignment in the current checkout. Run the next open item, verify its acceptance condition, record evidence here and in `docs/PROJECT_HANDOFF.md`, then continue. Stop at account access, product decisions, or release approval; do not retry an unchanged blocker.

## Completed locally

- [x] Compare Ted's handoff to this checkout. His staged source-machine diff is unavailable here; the current branch is `mobile-next`.
- [x] Repair unique pricing and trust descriptions, add the trust canonical, and add Organization/WebSite JSON-LD using the request CSP nonce on the production public homepage.
- [x] Preserve the existing public-page whitelist, sitemap, robots and private-route response protections. Focused SEO and search-index tests: 9/9 passed. Typecheck, changed-file lint, diff check and production build passed.
- [x] Response check with a local production build and isolated temporary databases: public homepage 200, two JSON-LD scripts with the response CSP nonce; ops `/trust` 404, zero JSON-LD scripts; preview homepage 200, zero JSON-LD scripts. The original layout placement exposed JSON-LD on an ops 404; moving it to the homepage fixed the issue.
- [x] Record read-only Search Console baseline: verified domain owner; 0 clicks and impressions in the three-month Web report; 0 indexed and 8 not indexed pages (report updated 30 November); no submitted sitemaps. Details: [SEARCH-CONSOLE-BASELINE-2026-12-04.md](SEARCH-CONSOLE-BASELINE-2026-12-04.md).
- [x] With owner approval, submit `https://floortest.app/sitemap.xml` to Search Console. The submitted row shows Success, last read 4 December, 13 discovered pages and 0 videos.
- [x] Verify live sitemap and public responses: sitemap is HTTP 200 XML with 13 public URLs; sampled public pages are 200 without `X-Robots-Tag`; HTTP and `www` root redirect to the canonical HTTPS host. The private receipt live request timed out, so local regression tests remain the evidence for that boundary.
- [x] With owner approval, push `mobile-next` commit `15a9422a`; Vercel Preview reached READY and GitHub Checks passed on tracked source. After owner opened the SSO-protected Preview, homepage/pricing/trust SEO markup was inspected and matched the intended Preview behavior.
- [x] Review the final diff and gates; recommend preview review, with the ignored local route causing the one full-suite failure. See [RELEASE-REVIEW-2026-12-04.md](RELEASE-REVIEW-2026-12-04.md).
- [x] Set a working two-stage conversion definition in [MEASUREMENT-PROPOSAL.md](MEASUREMENT-PROPOSAL.md), with explicit unknown categories and no claimed visit-to-person rate. Owner may revise before reporting.
- [x] Audit acquisition code. Vercel page views and first-party visit counts require consent. Visit counts aggregate by day, page, source and device. Forms record a first-touch source on invite/signup records, but the visit counts have no visitor identifier or join to those conversions.

- [x] Compare current source and observed Search Console state with Google Search Central and independent Bing/Schema.org guidelines. See [GUIDELINES-AUDIT-2026-12-04.md](GUIDELINES-AUDIT-2026-12-04.md).

- [x] Add page-specific descriptions and self-canonicals to the ten remaining public pages. Only metadata declarations changed; legal body copy is intact. Typecheck, full lint (0 errors, 5 existing warnings), permission checks and focused SEO/private-indexing tests passed (9/9). The full local suite was interrupted after 232 passing tests when output stalled for over a minute; GitHub Checks on pushed commit `39652ace` subsequently passed the full suite, typecheck, lint, permission checks and production dependency audit. Vercel Preview for that commit reached READY.

## Next iteration

1. Owner review of the protected Preview, then a separate decision about a production release. No merge or production deployment has occurred.
2. After release, validate fetched production metadata and structured data in Search Console and Rich Results Test; then address the page-specific metadata and content work identified in the guideline audit.

## Boundaries

Never add private submission links, receipts, account, dashboard, admin or API routes to the public sitemap. Keep noindex/noarchive, cache and referrer rules. Do not invent product facts or competitor claims. Do not use Search Console or analytics settings as part of read-only baseline collection.
