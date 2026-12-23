# SEO guideline audit — 4 December 2026

Scope: current `mobile-next` source and the 4 December Search Console/live checks recorded in `WORK_LOOP.md`. The SEO code is in Preview, not production. This is a guideline comparison, not a claim of Google approval or indexing.

| Area | Finding | Assessment |
| --- | --- | --- |
| Crawl and indexing | Public whitelist contains 13 pages; sitemap lists those pages; private routes receive noindex controls. Live sitemap returned 200 and Search Console accepted it with 13 discovered URLs. | Aligned with Google technical and sitemap requirements. Verify live private responses again after release; one receipt request timed out. |
| Canonical URLs | HTTPS and www roots redirect to the preferred host. Homepage, pricing and trust have explicit canonical metadata. The other ten public pages had no explicit self-canonical at audit time. The local follow-up now adds them. | Partial. Google recommends self-referential canonicals, though omission alone is not an indexing failure. |
| Page descriptions | Homepage, pricing and trust have distinct descriptions. Contact and nine legal/policy/support pages inherited the homepage description at audit time. The local follow-up now gives each a page-specific description. | Partial. Google recommends accurate page-level descriptions. Legal page wording is owner/lawyer controlled; metadata changes need a separate content review. |
| Structured data | Organization and WebSite JSON-LD describe only verified site facts and appear on the production public homepage in local response tests. Preview has no JSON-LD. | Aligned in implementation. Validate the deployed production page with Google's Rich Results Test and URL Inspection after an authorized release. Structured data does not guarantee a rich result. |
| Helpful content and search intent | Search Console baseline showed 0 indexed pages and 4 public pages crawled but not indexed. At audit time the public search surface was principally a homepage, pricing, trust and policy pages. A new receiver workflow page is now in the local follow-up. | Open product/content work. Investigate indexing for individual URLs and prepare original, useful receiver-facing content tied to real search needs. Do not mass-produce thin landing pages. This is an inference, not a diagnosed reason for Google's indexing choice. |
| Sitemap hints | Sitemap includes `priority` and `changefreq`. | Harmless, but Google ignores both. Do not treat them as crawl or ranking levers. |

## Next actions

1. After release approval and deployment, inspect production homepage, pricing and trust with Search Console URL Inspection and Google's Rich Results Test. Compare fetched HTML, canonical, robots directive and JSON-LD.
2. Done locally: add accurate unique descriptions and self-canonicals for the ten remaining public pages. Only metadata changed; legal body wording is untouched. Verify rendered metadata in Preview before release.
3. Done locally: build a receiver workflow page from verified product behavior, link it from the homepage and footer, and add it to the public sitemap. Measure indexing and useful traffic after release before expanding.
4. Recheck Search Console indexing and Web performance on a dated cadence; sitemap acceptance and markup changes do not guarantee indexing or ranking.

## Sources

- Google Search Central: [technical requirements](https://developers.google.com/search/docs/essentials/technical), [SEO starter guide](https://developers.google.com/search/docs/fundamentals/seo-starter-guide), [meta descriptions](https://developers.google.com/search/docs/appearance/snippet), [canonicalization](https://developers.google.com/search/docs/crawling-indexing/consolidate-duplicate-urls), [sitemaps](https://developers.google.com/search/docs/crawling-indexing/sitemaps/build-sitemap), [Organization structured data](https://developers.google.com/search/docs/appearance/structured-data/organization), [structured data policies](https://developers.google.com/search/docs/appearance/structured-data/sd-policies).
- Independent primary references: [Bing Webmaster Guidelines](https://www.bing.com/webmasters/help/bing-webmaster-guidelines-30fba23a), [Schema.org Organization](https://schema.org/Organization), [Schema.org WebSite](https://schema.org/WebSite).
