# SEO release review — 4 December 2026

## Release status

The owner said “ship it 882”; SEO-only [PR #882](https://github.com/captainhuncho/floortest/pull/882) merged to `main` as `00aa1af4` on 4 December. The Vercel production deployment is READY and aliases include `floortest.app`. `main` was merged back into `mobile-next` as `9f0c1b57`; the push and its Preview deployment are READY. The PR's final tracked-source CI passed. The restricted Ops report was read after release for a 30-day baseline.

## Scope

- Distinct descriptions and self-canonicals for the 13 existing public pages; Organization and WebSite JSON-LD on the production public homepage only, with the response CSP nonce and safe escaping.
- One grounded receiver workflow page at `/receive-new-music`, linked from the homepage and footer. The public whitelist and generated sitemap include 14 pages. The route name is reserved against receiving-link handles.
- Aggregate qualified invite and claimed-link counts in restricted Ops → Beta metrics. Known search referrers are labelled likely organic; paid click IDs are reduced to a paid marker without storing the ID; unknown roles and sources stay explicit. No person-level visit join or conversion rate is claimed.
- Existing private-route noindex, cache/referrer and consent boundaries remain in place. Sitemap priority/changefreq hints were removed because Google ignores them.

## Evidence and limits

- Search Console's Page Indexing aggregate, last updated 30 November, showed 0 indexed and 8 excluded. Later read-only URL Inspection on 4 December reported the four previously crawled-but-not-indexed public URLs (`/`, `/trust`, `/content-rules`, `/privacy-choices`) as indexed. The live sitemap was submitted with owner approval and showed Success, 13 discovered URLs before this release.
- Local focused SEO/private-indexing and visit/handle suite: 36/36. Conversion classifier tests: 2/2. Typecheck, full lint (0 errors, 5 existing warnings), permission checks and production build passed.
- Full local suite: 1327/1328. The sole failure scans the pre-existing ignored local route `src/app/api/admin/data/route.ts`, which is absent from tracked source and untouched by this assignment. GitHub CI on tracked source passed the full suite, permission checks, lint, typecheck and production dependency audit for [`mobile-next` run 47333000915](https://github.com/captainhuncho/floortest/actions/runs/47333000915) and [PR run 47333043895](https://github.com/captainhuncho/floortest/actions/runs/47333043895).
- The new receiver page rendered in protected Preview with the intended title, description, single H1, canonical, internal links and layout. Earlier local response checks confirmed two nonce-matched JSON-LD scripts on the production-host homepage, none on Preview or an Ops 404. The Preview protection was not bypassed.
- After release, fetched production `/`, `/pricing`, `/trust`, `/receive-new-music`, `/sitemap.xml` and `/robots.txt`: each returned 200. The four sampled pages have the intended distinct title, description, canonical and one H1. The sitemap lists 14 URLs including the new page. The homepage has exactly two Organization/WebSite JSON-LD scripts with the response CSP nonce; the new page has none. Tested `/sent/invalid-receipt-token`, `/dashboard` and `/admin/metrics` responses retain `X-Robots-Tag: noindex, nofollow, noarchive` and have no JSON-LD. Search Console initially reported the newly released page as unknown to Google. Its live test on 4 December said the URL is available to Google and can be indexed; the indexing request was confirmed as added to a priority crawl queue. This is not an indexed result yet.
- In production Ops → Beta metrics, Last 30 days (4 November–4 December), the qualified receiver actions from search section showed **0 likely-organic invite requests of 2 qualified** and **1 likely-organic claimed link of 6 qualified**. It separately showed 1 invite request with source unknown and 5 with role unknown; for claimed links, 5 source unknown and 3 role unknown. These categories can overlap and are not additive. The period mostly predates this release, so it is a baseline, not a post-release uplift or a click-to-person conversion rate.
- Google's Rich Results Test crawled `https://floortest.app/` successfully on 4 December but reported “No items detected.” This is the test's rich-result output; fetched production HTML independently contains the two nonce-matched Organization/WebSite JSON-LD scripts. No rich-result display is claimed.
- Google indexing, rankings and recrawl timing are outside the app's control. The likely-organic metric is a first-touch browser-source heuristic, not proof of an individual Google click. Paid traffic with stripped campaign markers can look organic.

## Remaining follow-up

1. Recheck Search Console's indexed status for `/receive-new-music` after Google's crawl. Google controls recrawl and indexing timing.
2. Compare later Ops qualified receiver counts to the 4 December baseline, reporting unknown categories separately from likely organic.
3. Recheck Search Console indexed pages, non-brand impressions and clicks on a dated cadence. Build a second content page only if demand and product evidence justify it.
