# Search and AI discovery: four-week draft

**Status:** search and AI discovery work began on 4 December 2026 at the owner's request; the four-week sequence remains a planning draft. The [read-only baseline](SEARCH-AI-BASELINE-2026-12-04.md) and one sender content gap are now in the [active work loop](WORK_LOOP.md). No crawler rule, external account setting, outreach or paid placement has changed. Private pages stay out of search.

## Goal

Help a DJ, curator, label or radio show find FloorTest when asking how to receive and review new music. Help a producer understand where a track goes and what the private receipt means. Search results and AI answers should be able to describe the product accurately and link to a useful public page. Neither indexing nor an AI recommendation is guaranteed.

## Baseline to record in week 1

| Surface | Read-only check | Record separately |
| --- | --- | --- |
| Google Search | Search Console: indexed status of the public sitemap URLs (15 after the sender page release), non-brand queries, impressions, clicks, landing pages, and available generative AI reports | Search result clicks and AI feature impressions/clicks, where the property has enough data |
| Bing and Copilot | Bing Webmaster Tools: verification and sitemap status, search performance, and AI Performance if available | Search clicks versus AI citations and cited pages |
| ChatGPT search | Fetch public `robots.txt`; check `OAI-SearchBot` access to a sample of public URLs and confirm the host firewall does not block its published IP ranges where logs are available | Crawl eligibility, not assumed inclusion or recommendation |
| FloorTest | Ops → Metrics search landing sessions and qualified receiver actions; Ops → Visits source breakdown | Consent-gated sessions, invite requests and claimed links, with unknown sources retained |

Google's AI features use its core Search index and quality systems. Its current guide says indexed, snippet-eligible, useful pages matter; it does not require `llms.txt`, special AI markup or repeated long-tail keyword pages. OpenAI distinguishes `OAI-SearchBot` for ChatGPT search from `GPTBot` for training. A decision about training access is separate from search access. Bing's AI Performance reports aggregated citations, not clicks or rankings. Sources: [Google AI search guide](https://developers.google.com/search/docs/fundamentals/ai-optimization-guide), [Google's December 2026 guidance](https://developers.google.com/search/blog/2026/12/the-ai-search-conversation), [OpenAI crawler guide](https://developers.openai.com/api/docs/bots), [Bing AI Performance](https://www.bing.com/webmasters/help/ai-performance-9f8e7d6c).

The code currently allows public crawling for `OAI-SearchBot`, `PerplexityBot`, `Claude-SearchBot` and regular crawlers while disallowing private paths in `src/app/robots.ts`. Public pages are explicitly whitelisted in `src/lib/search-index.ts`; the sitemap lists those pages only. Verify live responses before changing these boundaries. `Google-Extended` is a separate content-use preference; do not change it as a growth tactic without an owner decision.

## The four-week sequence

| Week | Work | Decision and evidence |
| --- | --- | --- |
| 1: establish visibility | Record dated Search Console and Bing baselines; inspect public indexing and crawler access; collect 12–20 real search questions from query data, sales calls and sender/receiver support questions. Group by intent: receive tracks, review as a team, send safely, understand a receipt. | Choose only questions FloorTest can answer from verified product behavior. Note which reports have no data yet. |
| 2: improve one answer | Pick one high-intent question with a weak current answer. Improve an existing public page or draft one original page with a direct answer, real workflow, exact product boundaries, useful screenshots if permission exists, and a clear receiver or sender next step. Check title, H1, canonical, internal links, mobile render, sitemap and private-route isolation. | Publish only after page review and release approval. Avoid near-duplicate pages for every role or city. |
| 3: earn credible references | Prepare a short factual product description and one first-hand workflow demonstration for relevant DJ, radio, music-tech and producer publications or communities. Seek editorial coverage or genuine partner references; no paid placement presented as editorial. Link to the most useful page, not always the homepage. | Owner approves each recipient and message before any outreach. Track accepted references and referral visits, not guessed “authority scores.” |
| 4: review and repeat | Compare the same query groups, indexed pages, search clicks, AI citations where available, consented search sessions and qualified actions. Inspect any AI answer that actually surfaces FloorTest for factual accuracy, with the prompt, location and date recorded. | If visibility is still sparse, keep building evidence and useful pages; do not claim lift from one answer, one crawl or an indexing request. Select the next content question from observed demand. |

## Content candidates to validate, not an automatic page list

1. **How to receive new music without losing tracks in DMs:** show the receiver's link, callout brief, Review Queue and Prepare workflow. The shipped `/receive-new-music` page may already answer this; improve it before creating another URL.
2. **What happens after I send a track to a DJ:** a distinct answer shipped at `/after-you-send-a-track` in owner-approved PR #888, with exact signal meanings and private decisions. Monitor indexing and useful search demand before adding another page.
3. **How a small radio show or label reviews tracks together:** only if current team behavior and launch availability are verified; use a real walkthrough rather than generic team claims.

Each page needs a named audience, a real question, information unavailable in a generic answer, a clear next step and a reason to exist alongside current pages. Original screenshots and receiver experience can help, but require consent and must not expose tracks or private decisions.

## Recommendation check

Keep a small manual prompt set for research, such as “How can a DJ collect and review new music without losing files in DMs?” and “What tools let producers see whether a DJ listened to a track?” Run it periodically across available search/AI products in a clean session. Record the exact prompt, date, location, whether FloorTest appeared, linked page, cited facts and competing options. Treat this as a directional sample: AI answers vary by context and can change between runs. A mention without a link is not a visit; a citation is not a signup.

## Guardrails

- No promises of rankings, AI inclusion or rich results.
- No fabricated reviews, partner names, comparisons, usage figures or public case studies.
- No programmatic keyword pages, AI-written filler, paid links or indiscriminate backlink campaigns.
- No private receipts, account routes or receiver links in the public sitemap. Keep the existing privacy and noindex protections.
- Measure Search Console clicks, AI citations, site sessions and qualified receiver actions as distinct populations.
