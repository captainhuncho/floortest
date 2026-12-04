# Search and AI discovery baseline — 4 December 2026

Read-only observations for the search and AI discovery loop. These are snapshots, not proof of a ranking change or of AI recommendation eligibility on every service.

## Google Search Console

The `sc-domain:floortest.app` property was open under the verified owner account. The three-month Web Performance report, last updated six hours before inspection, showed **0 clicks, 0 impressions and no query rows**. Insights for the last 28 days said **No clicks**. The Page indexing aggregate still displayed **0 indexed, 8 not indexed**, but its last update was **30 November**. Earlier URL Inspection on 4 December reported four of those previously excluded URLs as indexed; the aggregate is older than that inspection. Do not read its 0 as the current count of indexed pages.

The submitted `https://floortest.app/sitemap.xml` row showed **Success**, submitted and last read 4 December, with **13 discovered pages**. The live sitemap now lists **14** public URLs after the receiver page release. Search Console has not yet shown the later sitemap count. No generative AI report data was visible in the property; with no Web impressions or clicks, there is no query evidence to choose a new content topic by search volume.

## Bing and Copilot

Bing Webmaster Tools opened to its public landing page and asked for sign-in. No authenticated property, sitemap, search performance or AI Performance data was inspected. The owner or an authorised account holder must connect or open the property before those numbers can be called a baseline. Bing's AI citations, if later available, are distinct from clicks.

## Live technical access

`https://floortest.app/robots.txt` returned public allow rules for regular crawlers and `OAI-SearchBot`, `PerplexityBot` and `Claude-SearchBot`, with private app/API/auth paths disallowed. The live sitemap returned 14 public URLs. A request to `/receive-new-music` with an `OAI-SearchBot` user agent returned HTTP 200 without an `X-Robots-Tag` noindex header. This checks user-agent handling from our request, not that a verified OpenAI crawler IP can pass every firewall rule. Production logs or provider diagnostics are needed for that narrower claim.

## Highest-impact controllable gap

The public receiver workflow page answers how DJs collect and review tracks. Its only sender explanation is a short receipt paragraph. The public site has no dedicated, indexable answer for what happens after a producer sends a track. The first content iteration adds one distinct sender page with exact receipt meanings, private decision boundaries, retention and a path to recover a receipt. It does not create a series of near-duplicate keyword pages.

## Next read-only comparison

After Google has had time to crawl the new page, recheck URL Inspection, query and page reports, and any available AI report. Once Bing access exists, record property verification, sitemap, search queries and AI citations. Keep Google clicks, AI citations, consented landing sessions, invite requests and claimed links separate.
