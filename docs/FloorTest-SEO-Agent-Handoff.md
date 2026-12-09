# FloorTest SEO — agent handoff report

Date: 2026-12-04 UTC (portability correction recorded 09:42:40Z)
Owner: Captain
Coordinator: Ted (Chief of Staff)
Outcome: handed off — technical foundation built, tested and independently approved; measurement and publication gates remain

## Important portability warning

This report is evidence and a work plan, not proof that the receiving checkout contains the SEO diff. Captain relayed that one receiving machine is on `mobile-next@f2e266af`; its pricing page has a canonical, its trust page still lacks one, and Ted's `seo/foundation` worktree is not present there. Treat that checkout report as collaborator-provided evidence requiring local verification.

Ted's implementation and all cited test/review results apply to the staged, uncommitted diff in the source-machine worktree `/opt/data/profiles/ted/home/worktrees/floortest-seo-foundation`, branch `seo/foundation`, base HEAD `40b18cb9b053f96de855b2538b8ea3825aaa685f`. They do not establish implementation or passing tests on `mobile-next@f2e266af`. Before building on this work, obtain the actual diff/patch or reimplement it in the receiving checkout, inspect every changed file, and rerun the checks there.

## Assignment

Continue FloorTest.app's approved immediate SEO priority: establish an authoritative measurement baseline and complete safe technical SEO repairs without exposing private routes or changing production.

FloorTest's category position is:

> FloorTest is the receiving and review desk for DJs, labels, radio and curators—one permanent link to receive new music, listen, decide, respond and prepare what they will play.

Do not position FloorTest as generic cloud storage or temporary file transfer. Comparisons with Untitled, Trackstack, WeTransfer, SwissTransfer and Dropbox must compare real workflows fairly and use current, source-backed facts.

## Current approved scope

1. Establish Google Search Console and consent-approved analytics baselines.
2. Define and measure a qualified organic conversion.
3. Repair metadata, canonical, structured-data, indexing, sitemap, redirect, rendering and performance defects.
4. Preserve all private-route indexing, cache and referrer protections.
5. Test and independently review the isolated implementation.

Not authorized: remote push, pull request, merge, production deployment, Search Console or analytics setting changes, external account creation, dependency changes, system-package installation, publishing new pages, outreach or contacting anyone.

## Findings

### Technical and indexability

- The homepage title already supports the receiving-desk category.
- Homepage, pricing and trust previously reused one generic description.
- The fetched trust page lacked a canonical.
- No JSON-LD was found on the sampled homepage, pricing and trust pages.
- The sitemap mainly covered homepage, pricing, trust, contact and legal/security pages; no substantial category, audience, workflow, comparison or educational library was confirmed.
- Existing indexing behavior is whitelist-based. Private, token, account, dashboard, admin, API and unknown routes retain noindex protections.
- Some private link pages must remain crawlable so search engines can see their page-level noindex directive; robots.txt is not a substitute.
- One sampled `site:floortest.app` search returned no result. This is a warning signal, not proof of non-indexing. Search Console is authoritative.

### Search category and intent

- FloorTest's defensible category is the receiver-side workflow: receive, listen, decide, reply and prepare tracks through one permanent link.
- Broad storage and transfer terms are weak primary targets because they place FloorTest against entrenched general-purpose products and do not express its strongest job.
- High-intent clusters include music submission and review, private music sharing, demo/promo management, receiving music as a DJ/label/radio/curator, and feedback/decision workflows.
- Untitled publicly emphasizes organizing and sharing work-in-progress music.
- Trackstack publicly emphasizes demo/promo workflow and professional networking.
- WeTransfer and SwissTransfer are file-delivery substitutes; Dropbox is general storage/collaboration. These are comparison targets, not the category FloorTest should imitate.
- Competitor claims must remain source-attributed and current. Comparison pages must not be thin name-swaps.

### Measurement

- Search Console Page Indexing and Performance baselines are not yet recorded.
- The repository includes consent-gated Vercel Analytics for public page views and separate first-party signed-in product analytics, but the production acquisition baseline and organic conversion attribution are not yet confirmed.
- Proposed primary conversion: a qualified invite request or claimed FloorTest link, segmented by receiver role.
- Page views alone are not success. Measure impressions, non-brand clicks, query movement, qualified conversions, landing-page conversion, relevant referring domains and branded-search growth.

## Current implementation

Local isolated worktree:

`/opt/data/profiles/ted/home/worktrees/floortest-seo-foundation`

Branch: `seo/foundation`
Starting HEAD: `40b18cb9b053f96de855b2538b8ea3825aaa685f`

Changed or new files:

- `src/lib/seo.ts` — shared descriptions, canonicals, Organization/WebSite JSON-LD, safe JSON serialization and CSP nonce extraction.
- `src/app/layout.tsx` — clearer description and public-production-only nonce-bearing JSON-LD.
- `src/app/pricing/page.tsx` — unique description and canonical.
- `src/app/trust/page.tsx` — unique description and canonical.
- `tests/seo-foundation.test.ts` — tests for positioning language, unique metadata, structured-data truth, script-closing protection and nonce extraction.
- `docs/seo/PROJECT.md` — complete findings and phased plan.
- `docs/seo/HANDOFF.md` — repository pickup contract.
- `AGENTS.md` and `CLAUDE.md` — direct compatible agents to the SEO records.

The nine files are staged locally. The attempted local commit was blocked because no Git author name/email is configured. No identity was guessed. No remote push, PR, merge or deployment occurred; the origin push URL remains disabled.

## Verification evidence

- Focused SEO and search-index suites: 11/11 passed using the repository-required react-server condition and test stub.
- Typecheck: passed.
- Changed-file ESLint: passed.
- Production build: passed; 123 static pages generated.
- `git diff --check` and staged diff check: passed.
- Full repository suite: 1325/1327 passed. Both failures were `spawnSync unzip ENOENT` because the host lacks the unzip executable; neither was an SEO assertion failure.
- Dependency audit: one critical-labelled development dependency finding in `cross-spawn@7.0.6` through ESLint. The advisories concern Windows argument/command injection; the current host is Linux. No automatic fix or dependency change was applied.

## Independent review

Sam (Testing) independently reviewed the complete diff and relevant indexing, proxy, CSP, sitemap and robots code. Verdict: **approve**.

Sam independently reran the 11 focused tests, changed-file lint, typecheck, production build and `git diff --check`; all passed. Sam confirmed the metadata and canonicals are supportable, JSON-LD uses only evidenced facts, less-than escaping prevents script termination, CSP nonce sourcing is correct, JSON-LD is excluded from preview and ops hosts, and private indexing remains whitelist-based.

Non-blocking improvement: add a layout-level rendering or response integration test proving that JSON-LD receives the request CSP nonce and stays absent on preview and ops hosts.

## Step-by-step plan

### Phase 1 — measurement and technical foundation

1. Obtain read-only Search Console access.
2. Record ownership, Page Indexing, sitemap status, queries, impressions, clicks, CTR and positions.
3. Confirm production consent-gated acquisition analytics.
4. Define the qualified conversion and organic-source attribution.
5. Add the non-blocking layout-level JSON-LD integration test.
6. Run the two ZIP tests where unzip already exists, or obtain approval before installing a system package.
7. Keep the cross-spawn development dependency decision in a separate bounded task.
8. Return a go/no-go release recommendation to Captain.
9. Obtain separate Captain approval before any remote push, PR, merge or deployment.

### Phase 2 — high-intent pages

1. Build the category pillar: music submission and review platform for DJs, labels, radio and curators.
2. Build audience pages for DJs and labels/A&R first, followed by radio, curators and producers/senders.
3. Build workflow pages for receiving demos, managing promos, private sharing, collecting tracks through one link, reviewing/keeping/passing/responding and preparing music for sets.
4. Add comparison pages only after distinct briefs and current source checks.
5. Give each page unique intent, product proof, title, description, H1, internal links, qualified CTA and success metric.

### Phase 3 — authority

1. Publish useful guides, checklists, delivery guidance, workflow templates and anonymized first-party insights.
2. Create resources worth citing rather than scaling thin content.
3. Pursue relevant directories, integrations, partnerships, expert contributions and genuine digital PR.
4. Do not buy links or use mass outreach.

### Phase 4 — improve from observed demand

1. Find pages with impressions but weak CTR.
2. Improve titles and descriptions.
3. Strengthen query clusters approaching page one.
4. Merge or redirect cannibalizing pages.
5. Improve internal links and conversion paths.
6. Choose the next content cluster from Search Console demand and qualified conversion evidence.

## Private-indexing boundary

Never index private submission links, receipt pages, dashboards, admin routes, APIs, account flows or sender-specific content. Preserve noindex/noarchive, cache and referrer protections. Treat `tests/search-index.test.ts` as a release gate.

Do not invent reviews, ratings, prices, FAQs or product capabilities in structured data. Do not promise rankings or deadlines. Do not treat competitor marketing claims as independent facts.

## Pickup contract for the receiving agent

1. Confirm the branch, starting HEAD and current staged diff.
2. State your bounded subtask, acceptance condition and write boundary before work.
3. Use a separate worktree for concurrent implementation; read-only review may inspect the existing worktree.
4. Do not repeat completed checks without a decision-relevant reason.
5. Preserve the private-indexing boundary and repository test flags.
6. Record confirmed findings separately from hypotheses.
7. Return outcome, exact evidence, unfinished work, next owner and any approval needed.
8. Do not perform any prohibited or production action.

## Immediate next owner and action

Next owner: Ted (Chief of Staff), coordinating the read-only measurement baseline. The shared browser remains under the owner's control, so Search Console inspection cannot begin until control is returned. No sign-in or setting should be touched by the receiving agent.
