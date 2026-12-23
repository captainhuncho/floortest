# SEO release review — 4 December 2026

## Recommendation

The SEO changes are on protected Preview and isolated in draft [PR #882](https://github.com/captainhuncho/floortest/pull/882), based on `main` without unrelated native work. Do not merge or deploy to production until the owner explicitly says “ship it.” Full CI for the latest measurement commit passed on both `mobile-next` and the isolated PR. The new content and Ops report have not been observed on production.

## Scope

- Distinct descriptions and self-canonicals for the 13 existing public pages; Organization and WebSite JSON-LD on the production public homepage only, with the response CSP nonce and safe escaping.
- One grounded receiver workflow page at `/receive-new-music`, linked from the homepage and footer. The public whitelist and generated sitemap will include 14 pages after release. The route name is reserved against receiving-link handles.
- Aggregate qualified invite and claimed-link counts in restricted Ops → Beta metrics. Known search referrers are labelled likely organic; paid click IDs are reduced to a paid marker without storing the ID; unknown roles and sources stay explicit. No person-level visit join or conversion rate is claimed.
- Existing private-route noindex, cache/referrer and consent boundaries remain in place. Sitemap priority/changefreq hints were removed because Google ignores them.

## Evidence and limits

- Search Console's Page Indexing aggregate, last updated 30 November, showed 0 indexed and 8 excluded. Later read-only URL Inspection on 4 December reported the four previously crawled-but-not-indexed public URLs (`/`, `/trust`, `/content-rules`, `/privacy-choices`) as indexed. The live sitemap was submitted with owner approval and showed Success, 13 discovered URLs before this release.
- Local focused SEO/private-indexing and visit/handle suite: 36/36. Conversion classifier tests: 2/2. Typecheck, full lint (0 errors, 5 existing warnings), permission checks and production build passed.
- Full local suite: 1327/1328. The sole failure scans the pre-existing ignored local route `src/app/api/admin/data/route.ts`, which is absent from tracked source and untouched by this assignment. GitHub CI on tracked source passed the full suite, permission checks, lint, typecheck and production dependency audit for [`mobile-next` run 47333000915](https://github.com/captainhuncho/floortest/actions/runs/47333000915) and [PR run 47333043895](https://github.com/captainhuncho/floortest/actions/runs/47333043895).
- The new receiver page rendered in protected Preview with the intended title, description, single H1, canonical, internal links and layout. Earlier local response checks confirmed two nonce-matched JSON-LD scripts on the production-host homepage, none on Preview or an Ops 404. The Preview protection was not bypassed.
- Google indexing, rankings and recrawl timing are outside the app's control. The likely-organic metric is a first-touch browser-source heuristic, not proof of an individual Google click. Paid traffic with stripped campaign markers can look organic.

## Production follow-up after approval

1. Merge only PR #882 under the repo's owner release process and confirm the production deployment. Do not merge all of `mobile-next`.
2. Check production homepage, pricing, trust, `/receive-new-music`, the sitemap and a private route for status, canonical, robots and JSON-LD; use Search Console URL Inspection and Google's Rich Results Test.
3. Read the new Ops qualified receiver counts and report unknown categories separately from likely organic. Recheck Search Console indexed pages, non-brand impressions and clicks on a dated cadence. Build a second content page only if demand and product evidence justify it.
