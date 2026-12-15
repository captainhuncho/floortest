# SEO work loop

Updated: 4 December 2026. This is the active checklist for this assignment in the current checkout. Each iteration: inspect fresh evidence, choose the highest-impact verified gap, implement one bounded change, run the relevant gates, verify Preview, record the result here and in `docs/PROJECT_HANDOFF.md`, then repeat. Stop only when the next action needs the owner (including production release), or when the SEO assignment's controllable work is complete. Do not retry an unchanged blocker or treat search-engine recrawl delay as an implementation failure.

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

## Current iteration

**Receiver page improvement, 6 December:** the existing indexed page answers the receiver question, so no second URL is needed. Add one labelled example showing a callout brief, account-free send, private Keep / Not for me decision and Prepare. The existing tour screenshots depict older layouts and are unsuitable for this public page. Check the rendered page at phone and desktop widths before the Desk considers release.

**Search and AI discovery continuation, 4 December:** [baseline](SEARCH-AI-BASELINE-2026-12-04.md). Work in bounded rounds: observe live evidence → choose one verified gap → implement → run privacy/indexing and release gates → inspect Preview → update this loop and [PROJECT_HANDOFF.md](../PROJECT_HANDOFF.md) → repeat. Google recrawl and ranking are external delays; Bing property access is a separate account gate. The current code round adds one sender answer page; production still needs the owner's release word.

1. [x] Reinspect the four previously excluded public URLs. Search Console URL Inspection now says all four are indexed; the older 0-indexed aggregate was last updated 30 November. Evidence: [SEARCH-CONSOLE-BASELINE-2026-12-04.md](SEARCH-CONSOLE-BASELINE-2026-12-04.md), follow-up section.
2. [x] Build one useful receiver workflow page at `/receive-new-music`, with a distinct title, description, H1, canonical, grounded product details, CTA and contextual links. Add it to the explicit public whitelist, homepage and footer. The sitemap now draws 14 pages from the whitelist; ignored `priority` and `changefreq` hints were removed. The new path is reserved against account handles. Focused SEO/private-indexing tests: 9/9; visit/indexing suite: 36/36; typecheck, changed-file lint, full lint (0 errors) and production build passed. Full local suite: 1324/1326 before the handle fix; its other failure is the known ignored local admin file. Tracked-source CI is the final full-suite gate.
3. [x] Production build and rendered Preview check passed for the new page: title, description, one H1 and canonical render; internal links and layout are visible. The SEO-only draft PR is [#882](https://github.com/captainhuncho/floortest/pull/882), isolated from unrelated native changes. Tracked-source CI passed for the content commit on both `mobile-next` and draft PR #882.
4. [x] Close the source-attribution gap on non-home public landings: preserve the existing session-scoped first touch on public reading and pricing pages; mark paid click IDs without retaining their values. Add grouped qualified receiver counts to restricted Ops → Beta metrics, with conservative referrer classification and explicit unknowns. Classifier tests 2/2, typecheck, full lint (0 errors), permission checks and production build passed. Full local suite: 1327/1328; the sole failure scans the pre-existing ignored local admin file. Tracked-source CI passed the full suite on `mobile-next` and isolated PR #882; Vercel Preview reached READY for both.
5. [x] Complete the [release review](RELEASE-REVIEW-2026-12-04.md) for isolated draft PR #882. The PR is mergeable, Vercel is READY, and its Checks passed. `main` remains unchanged until the owner's explicit “ship it.”
6. [ ] After an authorized production release, inspect fetched production metadata, canonical, robots and JSON-LD in Search Console and Rich Results Test; then monitor indexing and impressions without claiming a guaranteed ranking or recrawl date.

The next content expansion depends on observed search demand and evidence from this first page. Do not create a stack of near-duplicate audience pages.

## Boundaries

Never add private submission links, receipts, account, dashboard, admin or API routes to the public sitemap. Keep noindex/noarchive, cache and referrer rules. Do not invent product facts or competitor claims. Do not use Search Console or analytics settings as part of read-only baseline collection.
