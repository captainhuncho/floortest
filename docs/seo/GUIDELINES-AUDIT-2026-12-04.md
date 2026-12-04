# SEO guideline audit — 4 December 2026

Scope: the 4 December `mobile-next` implementation, owner-authorized production release #882, and the Search Console/live checks in `WORK_LOOP.md`. This is a guideline comparison, not a claim of Google approval or indexing for every URL.

| Area | Finding | Assessment |
| --- | --- | --- |
| Crawl and indexing | The deployed public whitelist and sitemap contain 14 pages; sampled private routes return `noindex, nofollow, noarchive`. The live sitemap is 200; Search Console's earlier Success row showed 13 discovered URLs before the new page shipped. Search Console live inspection says the new page can be indexed, and its indexing request was accepted. | Technical controls verified in production. The new page's actual indexed status remains pending Google's crawl. |
| Canonical URLs | HTTPS and www roots redirect to the preferred host. All 13 previous public pages now have distinct self-canonicals; the new receiver page also has one. Production samples for homepage, pricing, trust and receiver page matched. | Implemented. The sampled canonicals are correct; Google may still choose a different canonical. |
| Page descriptions | The ten previously generic public descriptions now have page-specific text, alongside homepage, pricing and trust. Production samples matched. Legal body wording was not changed. | Implemented. Search snippets remain Google's choice. |
| Structured data | Exactly two Organization and WebSite JSON-LD scripts appear on the production public homepage with the response CSP nonce; none appeared on the sampled private or receiver pages. Google's Rich Results Test crawled the homepage successfully on 4 December but reported “No items detected.” | The markup and isolation were verified in fetched production HTML. The Rich Results Test reported no rich-result item; do not claim rich-result eligibility or display. |
| Helpful content and search intent | Later URL Inspection says the four formerly excluded public URLs are indexed. The new receiver workflow page is live with grounded product detail, contextual links and a qualified CTA. Search Console initially said it was unknown to Google; the live test said it can be indexed and the indexing request was accepted. | One useful workflow page is shipped. More pages depend on observed search demand and product evidence; neither indexing nor ranking is guaranteed. |
| Sitemap hints | The shipped sitemap omits `priority` and `changefreq`. | Resolved; Google ignores both hints. |

## Next actions

1. Completed: inspect production public metadata, canonical, robots, sitemap and JSON-LD; test the new URL live in Search Console and the homepage in Google's Rich Results Test.
2. Completed: add unique descriptions and self-canonicals for the ten previously generic public pages without editing legal body wording.
3. Completed: publish one grounded receiver workflow page with contextual links and a qualified CTA; request indexing after a successful live test.
4. Recheck the new page's indexed status, non-brand impressions and the qualified-action baseline on a dated cadence. Sitemap acceptance and an indexing request do not guarantee indexing or ranking.

## Sources

- Google Search Central: [technical requirements](https://developers.google.com/search/docs/essentials/technical), [SEO starter guide](https://developers.google.com/search/docs/fundamentals/seo-starter-guide), [meta descriptions](https://developers.google.com/search/docs/appearance/snippet), [canonicalization](https://developers.google.com/search/docs/crawling-indexing/consolidate-duplicate-urls), [sitemaps](https://developers.google.com/search/docs/crawling-indexing/sitemaps/build-sitemap), [Organization structured data](https://developers.google.com/search/docs/appearance/structured-data/organization), [structured data policies](https://developers.google.com/search/docs/appearance/structured-data/sd-policies).
- Independent primary references: [Bing Webmaster Guidelines](https://www.bing.com/webmasters/help/bing-webmaster-guidelines-30fba23a), [Schema.org Organization](https://schema.org/Organization), [Schema.org WebSite](https://schema.org/WebSite).
