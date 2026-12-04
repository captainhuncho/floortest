# Search Console baseline — 4 December 2026

Read-only inspection of the `sc-domain:floortest.app` property in Google Search Console. Account shown: Maxwell Adjavon; Settings reports “You are a verified owner.” The baseline was recorded before the separately approved sitemap submission. No validation was requested.

## Performance

Search type: Web. Selected range: 3 months. Chart span shown: 8 October–2 December 2026. Report last updated about three hours before inspection on 4 December.

| Metric | Value |
|---|---:|
| Clicks | 0 |
| Impressions | 0 |
| Average CTR | 0% |
| Average position | 0 (no data) |
| Queries | No data |

These are Search Console report values, not a claim that Google has never crawled the site.

## Page indexing

Report last updated 30 November 2026: 0 indexed pages and 8 not indexed pages.

- **Crawled, currently not indexed (4):** `https://floortest.app/`, `/trust`, `/content-rules`, `/privacy-choices`. All show last crawl 1 December 2026. This was the public-page indexing status in the older aggregate report; the later URL Inspection follow-up below supersedes it for these four URLs.
- **Excluded by noindex (4):** `http://floortest.app/`, `http://www.floortest.app/`, `https://www.floortest.app/` (last crawl 13 November), and `https://floortest.app/cookies` (last crawl 10 November). These observations may reflect older site-gate responses or host behavior; current live responses must be checked before diagnosing or changing rules.

## Sitemaps and property

At baseline the Sitemaps report listed **0 submitted sitemaps**. After owner approval on 4 December, `https://floortest.app/sitemap.xml` was submitted. Search Console then showed **Success**, last read 4 December, **13 discovered pages**, 0 videos. The live `https://floortest.app/sitemap.xml` returned HTTP 200 with XML and listed 13 public URLs. It is now submitted in Search Console. Settings reports valid robots.txt files and 462 crawl requests in the last 90 days. The domain property was added 9 October 2026.

## URL Inspection follow-up — 4 December 2026

The earlier Page Indexing report was last updated 30 November. A later read-only URL Inspection on 4 December returned **“URL is on Google”** and **“Page is indexed”** for all four URLs the older report listed as crawled but not indexed: `/`, `/trust`, `/content-rules`, and `/privacy-choices`. The homepage detail showed a successful Googlebot smartphone fetch on 1 December, crawl and indexing allowed, user-declared canonical `https://floortest.app/`, and Google-selected canonical “Inspected URL.” The dashboard aggregate is a historical snapshot, not evidence that those four are still excluded. This does not establish traffic, ranking or indexing for the other nine public URLs. No indexing request was made.

## Next decisions

**Post-release follow-up, 4 December:** Owner-authorized PR #882 added `/receive-new-music` to production. URL Inspection initially said “URL is not on Google” and “URL is unknown to Google.” Its live test at 3:55 p.m. said “URL is available to Google” and “Page can be indexed.” The indexing request was confirmed as added to Google's priority crawl queue. The live sitemap now lists 14 public URLs; the older Search Console Success row still reported 13 discovered URLs before this release. Recheck indexed status after a crawl, without treating the request as proof of indexing.

1. Live read-only checks on 4 December: homepage, `/trust` and `/cookies` returned HTTP 200 without an `X-Robots-Tag`; sitemap returned HTTP 200 XML; `http://floortest.app/` and `https://www.floortest.app/` returned 308 redirects to `https://floortest.app/`. The sampled private receipt request timed out, so live private response protection remains verified by local tests, not this live check. Preserve private-route noindex protections.
2. Completed after owner approval: submit `https://floortest.app/sitemap.xml` and verify Search Console Success with 13 discovered pages.
3. After a release, monitor this report for newly discovered/indexed public pages. Do not assume submitting a sitemap guarantees indexing.
