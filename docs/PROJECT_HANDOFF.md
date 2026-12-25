# FloorTest project handoff

**Send test build, 21 December 2026.** Recipient-first web Send with a fixed domain and Recent, on the combined website branch. Sent uses the existing private history. Track and eligible folder uploads are unchanged. Project sharing remains a separate prototype.

**Contacts search (21 Dec)** The owner chose no rings. The existing search border changes colour on focus. Check keyboard focus and blur on desktop and touch focus on a phone.

**Website sidebar (21 Dec)** At 600px and above, Contacts, Activity, permitted Analytics and How it works move from the Floor card into the sidebar below the main links. Phones retain their card and tabs.

**Website regression fixes, 21 December 2026.** The first combined run found three unit and nine browser failures. The focused rerun passed 25 unit tests and 18 browser tests including mobile Details and Undo, desktop batch actions, reopening More after a private note, and interrupted upload recovery. The follow-up fixes late resize dismissal and keeps the original playback slider in sync in WebKit. Six focused Chromium tests and the WebKit Sent flow passed. Direct automated navigation crashed the WebKit process, so the test follows the receipt link and opens Contacts in another tab. Same-tab mobile Safari remains unverified. Check the full suite and obtain independent review before preview.

**Website #563, 21 December 2026.** Local integration of the website redesign and personal Sent playback with the iPhone trial changes on codex/web-people-profile-21dec. Review Contacts, personal recipients, Send drafts and Settings together. Safety review and preview verification remain open.

**Review Queue, 20 December 2026.** Website part 2 (#563) recovered on main e0296031 with the changes after ac189302. The Queue now tracks each pending answer separately, checks Undo results, preserves unsent drafts and restores playback after a refused decision. The approved phone menu and wording are in the receiver guide. Local only. Safety and both readers need the new changes, followed by full checks, browser tests and Design pictures. The live reply fix (#664) remains separate.


**Purpose:** one current baton for the owner, Codex, Claude, Ted and the Forza team.
**Status:** SEO and Ops Metrics handoff refreshed on 4 December 2026 against `origin/main` `7a4eff39`; the Ops Metrics code was verified at `mobile-next` `73d67cc1`. The broader project reconciliation originated in merged
[#879](https://github.com/captainhuncho/floortest/pull/879); verify older non-SEO items against current code and board before acting on them.
**Maintenance rule:** every Codex, Claude, Ted or Forza session that changes project state, verifies behaviour, records
an owner decision or finds a blocker updates this file before handing off. Replace stale lines; never stack a
contradicting note under an old one. A session that changes nothing material leaves it alone.

This page is the baton, not a specification and not a to-do list. When sources disagree, use this order:

**Vercel cost control, 14 December 2026:** the owner asked to move routine build/test work off Vercel after a 14 Nov–13 Dec export showed $72.45 in FloorTest usage ($43.53 Build CPU, $23.60 Function Storage). A Codex branch from `origin/main` `816f9a1a` adds GitHub's production-style build and a Vercel branch gate for `main` and `mobile-next`; it is not shipped. Local typecheck, permission checks, production build and 1713/1713 throttled tests passed; lint had zero errors and five pre-existing warnings. Next: PR/CI, Safety review, Desk release on the owner's release words, then verify both release branches and the next invoice. Keep the existing migration and owner preview gates.

1. the owner's latest direct decision (release words count only when typed in the Desk session);
2. verified code and production behaviour;
3. the detailed source document linked below;
4. this handoff.

The one implementation checklist is [06-plan.md](06-plan.md). Change it, the affected detailed doc and this page
together. Archived handoffs (`docs/archive/`, `docs/handoffs/`) are history and evidence, never current instructions.

**New website design, 19 December 2026:** the owner approved the drawings and said "Start part 1". Batch 1 of 10 (the desk's
frame, the Floor, Search and the first Settings page) is built on the local branch `claude/web-batch-1-frame-floor-849c53`
from `0341a085`; it is not pushed, on the test link or live. Next: checks, Design's look at the pictures, Safety's review
of the exact head, then the owner's try. Other pages keep today's look until their batch
([04-design.md](04-design.md#the-new-website-design-batch-1-19-dec)).

## Read before working

| Need | Source of truth |
| --- | --- |
| Product and screen behaviour (web and native) | [01-product.md](01-product.md), [product/receiver.md](product/receiver.md), [product/sender.md](product/sender.md), [product/ops.md](product/ops.md) |
| Floor and Queue proposal (owner and Codex, 30 Nov to 3 Dec) | [floor-flow-handoff-2026-11-30.md](floor-flow-handoff-2026-11-30.md), concepts in [rollout/queue-concepts/](rollout/queue-concepts/) |
| Click-by-click journeys | [03-app-flow.md](03-app-flow.md) |
| Design system | [../DESIGN.md](../DESIGN.md), [04-design.md](04-design.md) |
| Data, permissions, retention | [05-data.md](05-data.md), [DATABASE.md](DATABASE.md), [11. Authentication & Security.md](11.%20Authentication%20&%20Security.md), [../SECURITY.md](../SECURITY.md) |
| App API (`/api/v1`) | [5. API.md](5.%20API.md) |
| Operations, Neon, recovery | [operations.md](operations.md), [services.md](services.md) |
| Goal and lanes | [goal.md](goal.md) |
| App Store readiness | [app-store-review.md](app-store-review.md) |
| Release evidence | [evidence/](evidence/) |
| Work and release rules | [../AGENTS.md](../AGENTS.md), [../CLAUDE.md](../CLAUDE.md), [working.md](working.md) |

## Product in one paragraph

FloorTest is the receiving desk for new music. A receiver shares one permanent link; a sender can send without an
account; the receiver listens and privately chooses **Keep** or **Not for me**; the sender gets an honest private
receipt: Delivered, Listened, Downloaded, Replied, Played out. Receiver and sender are activities, not separate account
types.

**Website Sent and Contacts · 21 Dec** The owner confirmed the iPhone trial at 965926fa and requested website parity. Branch codex/web-sent-conversations-21dec targets main for inclusion with the website update. Check the personal Send flow in e2e/sent-original.spec.ts and the receiver history in tests/contact-history.test.ts. Browser originals last within Send in one tab. Public receipt access is unchanged. Local work awaiting Safety and preview.

## Current direction (owner)

- **Native app first (29 Nov):** "everything we're doing now is to finish the native up. don't touch the web.. native
  app is the goal". Web screen work is paused, including the web drafts (#670, #673, #674, #677, #678, #679). Server
  and `/api/v1` routes the app needs still count as native work.
- **Order agreed in the Desk:** finish the Floor catch-up list, then App Settings with the profile card, player gaps 1
  to 7, offline, player gaps 8 to 11. The web drafts come after, and only on the owner's word.
- **Feel:** behaves like Untitled (patterns only), in FloorTest's own design. "Nothing hidden" does not mean adding
  everything. The Floor is the focus.
- **Per-row save** is parked until the offline work.
- **Shipping pause (14 Nov, still in force):** nothing merges to `main`, deploys or migrates live in any lane,
  `lane:auto` included, without the owner's own word. [goal.md](goal.md) still describes `lane:auto`; the pause
  overrides it until the owner lifts it.

## SEO assignment (production released, indexing follow-up)

**Search/AI continuation, 4 December:** the owner authorised a fix loop. The [read-only baseline](seo/SEARCH-AI-BASELINE-2026-12-04.md) found 0 clicks and impressions in Search Console's three-month Web report, an older 30 November indexing aggregate, a successful sitemap row that still shows 13 discovered pages while live serves 14, and no authenticated Bing Webmaster Tools property. Live robots allows `OAI-SearchBot`, and its user-agent request to the public receiver page returned 200 without noindex; provider-IP firewall access is unverified. The highest-impact controllable gap is the lack of a dedicated public sender answer. `mobile-next` now has `/after-you-send-a-track` with exact receipt meanings and privacy boundaries, plus canonical, sitemap reservation and internal links. Focused search/privacy tests passed 35/35; full tests 1330/1330, typecheck, lint (0 errors, 5 existing warnings), permission checks and production build passed locally. Preview, release review and an owner release word remain. Continue the observe → fix → verify loop in [seo/WORK_LOOP.md](seo/WORK_LOOP.md); do not treat crawler access as an AI recommendation.

On 4 December, the owner asked for growth drafts covering both search/AI recommendations and a founding-receiver push. The four-week plans are [seo/SEARCH-AI-DISCOVERY-DRAFT.md](seo/SEARCH-AI-DISCOVERY-DRAFT.md) and [rollout/founding-receiver-four-week-draft.md](rollout/founding-receiver-four-week-draft.md). Search and AI work has begun with a baseline and a `mobile-next` sender page; the receiver push remains a proposal. No outreach, crawler change or paid placement has begun. The plan's one to-do list remains [06-plan.md](06-plan.md). Search and AI discovery should be measured separately from receiver activation and seven-day decisions.

The 4 December source handoff is [FloorTest-SEO-Agent-Handoff.md](FloorTest-SEO-Agent-Handoff.md); its staged source-machine diff was unavailable, so this checkout has a separate implementation. On `mobile-next`, public descriptions and canonicals, production-homepage nonce-bearing Organization/WebSite JSON-LD, a receiver workflow page and an aggregate Ops likely-organic conversion report are implemented. The public whitelist includes only the site's own public pages; private indexing, cache and referrer boundaries remain. The source capture on public landings uses the existing session-scoped field and stores a paid marker without click IDs. It does not join visits to people or claim a conversion rate. The [measurement definition](seo/MEASUREMENT-PROPOSAL.md) keeps unknown roles and sources explicit.

Search Console's 30 November aggregate showed 0 indexed pages, but read-only URL Inspection on 4 December says the four previously crawled-but-not-indexed public URLs are now indexed. The submitted live sitemap showed Success with 13 discovered URLs before PR #882; production now serves the new receiver page and a 14-URL sitemap. Baseline and follow-up evidence: [seo/SEARCH-CONSOLE-BASELINE-2026-12-04.md](seo/SEARCH-CONSOLE-BASELINE-2026-12-04.md). The receiver page rendered correctly in protected Preview. Local focused SEO/visit tests passed 36/36, conversion classifier tests 2/2, and typecheck, lint, permission checks and build passed. The full local suite was 1327/1328 because a pre-existing ignored local admin route is scanned; both latest tracked-source CI runs passed.

An SEO-only draft [PR #882](https://github.com/captainhuncho/floortest/pull/882) starts from `main` and excludes unrelated native changes. It is not merged. Protected Preview is READY, and the latest PR and branch Checks passed the full suite and other gates. The open release gate and post-release checks are in [seo/WORK_LOOP.md](seo/WORK_LOOP.md) and [seo/RELEASE-REVIEW-2026-12-04.md](seo/RELEASE-REVIEW-2026-12-04.md). Production still requires the owner's explicit “ship it.”

The owner requested a clearer Ops Metrics view for visits arriving from search. A new `mobile-next` slice leads with Search acquisition and defines a search landing as the first consented page in one browser tab session, with reloads excluded. It records only a non-identifying tab flag and distinguishes referrers from UTM tags in new daily aggregates. This is not distinct people or a Google Search result click count; older untagged rows remain unclassified. Focused visit/SEO tests (31/31), typecheck, lint (0 errors), permissions and production build passed locally. The full suite passed 1326/1327 locally; the identity approval test passed alone, and tracked-source [CI run #47375591440](https://github.com/captainhuncho/floortest/actions/runs/47375591440) passed the full suite and other gates. Signed-in Ops verification passed in the isolated local e2e harness; Preview does not have configured Ops access. The working definition is in [seo/MEASUREMENT-PROPOSAL.md](seo/MEASUREMENT-PROPOSAL.md), with the implementation item in [06-plan.md](06-plan.md).

### Claude pickup — Ops search acquisition

- **Branch and boundary:** `mobile-next` at `73d67cc1` contains the new Metrics slice and a merge of concurrent #880 documentation. It is on protected Preview, not `main`. The owner has not said “ship it” for this Metrics change.
- **Behavior to inspect:** `src/app/admin/metrics/page.tsx` leads with Search acquisition, then product health and the funnel. Its search landing count reads `visit_counts` rows with verified `ref:` search hosts. `src/app/api/visit/route.ts` distinguishes `ref:` from `utm:`; `src/components/Visits.tsx` and `src/lib/visit-beacon.ts` use one non-identifying tab flag after consent so reloads do not add visits. Old unprefixed sources are unclassifiable; no person, IP, cookie or cross-session identifier is kept in the count.
- **Evidence:** focused visit and SEO tests 31/31, typecheck, lint with 0 errors, permission checks and production build pass. Full local suite 1326/1327; the unrelated identity approval test passed in isolation. [GitHub Checks run #47375591440](https://github.com/captainhuncho/floortest/actions/runs/47375591440) passed the full suite and other gates. Vercel Preview for `73d67cc1` is READY at `https://floortest-ky3wbldyw-maxwelladjavon-5776s-projects.vercel.app`. The isolated local `e2e/ops-metrics-acquisition.spec.ts` passed with a seeded Ops admin, period navigation, Visits link and 390 px no-overflow check.
- **Next step:** Preview lacks `ADMIN_EMAILS` and `OPS_URL`, so its `/ops-login` page is not a usable Ops test environment. Use the isolated local e2e harness for further authenticated Ops checks. Review the metric definition with the owner, then wait for a fresh owner release word before merging this Metrics change into `main`; inspect production Ops only after that release.

## Scanner operations

On 13 Dec the Forza scanner passed the installed authenticated health and EICAR checks. Both systemd timers were enabled and the first scheduled health check passed. Forza logged a clean verdict at 01:53:51 UTC for the production test upload. Receipt or Queue delivery was not independently verified. See the [scanner outage runbook](../scanner-vps/RUNBOOK.md#recover-from-a-scanner-outage).

## Ops scanner recovery

The scanner recovery change adds hold reasons, the existing leased retry and destination record IDs to **Platform → Jobs → Held uploads virus check**. See [Operations](operations.md) for operator steps. Live since 13 Dec (#1030, main e26b2c34).

## What is live

- **Website (`floortest.app`, `main` at `728048f1`):** sending, review, collections, Prepare and downloads, plans by
  request, Google sign-in, sign-up with a human check, waitlist, Ops with roles, and the Ops database panel reading live
  PostgreSQL plus fixed GET-only Neon status calls. The production site lock (Coming soon) has been off since 25 Nov
  ([#827 and #828 report](evidence/2026-11-27-release-827-828-waitlist-no-thanks.md)); the five-person pre-beta (B0)
  is not recorded as run.
- **Backend and data:** one Next.js backend on Vercel, PostgreSQL on Neon (Launch plan; 7-day restore history and the
  organisation spend notification verified), audio in Cloudflare R2 (`floortest-audio-eu`), uploads scanned by the
  ClamAV container with held-upload recovery. Customer and Ops sign-in are separate.
- **App API (`/api/v1`, live):** sign-in and sign-up, Floor numbers, queue with the sender's message, artwork, Played
  out, Prepare (crate status, clear, reply, download), send switch and send guards, Projects (read only), collection
  covers, settings, profile picture, server-counted Listened, the plan's display name in `/api/v1/me` (`planName`,
  #900), the share card (`/api/v1/share-card`, #907) and search of the desk's own tracks and contacts
  (`/api/v1/search`, #910). The four same-desk keys are validated in production (migration 0164, #911).
- **Native SwiftUI app (`mobile/native-ios/`):** merged on `main`, but it reaches nobody through a store. It runs only
  as an internal build on the owner's devices. Merged: sign-in and two-step sign-in, welcome and sign-up, terms, tab bar
  (Floor, Collections, Queue, Prepare, Send), Floor home and its load-failure screen (#865, #871), the Floor catch-up list (#873), the logo top left on every tab (#885), the new-track banners and counts (#890; a track stays new until played), the bold banner, one-line week summary and link card (#891), Floor re-reads on return and every minute (#899), collections opening in the Collections tab (#903), no Beta tag in the app (#895; the website keeps it), the plan line (#900) and the Open for tracks switch (#892) on Your link, the standard Prepare button with Played it out in the ••• menu (#902), the share card sheet (#908), the Search screen (#909), Queue card with swipe
  and held Undo (#867), Prepare and Send (#848), log-out confirm, Played out read as a status by VoiceOver (#870).
- **Capacitor wrapper (`mobile/`)** stays as the backup store path. Do not remove it.
- **SEO foundation (#882, live since 4 Dec):** the `/receive-new-music` page, page descriptions and canonical links on
  the public and legal pages (metadata only), JSON-LD, sitemap and search index, a remembered visitor source (only after
  Accept on the cookie banner since #887, 5 Dec), the sender page `/after-you-send-a-track` (#888, merged outside the
  Desk and kept on the owner's word), and an
  Ops search-acquisition section. Merged by the owner on GitHub (`00aa1af4`) without the Desk or a Safety clear; kept
  on his word ([#882 report](evidence/2026-12-04-release-882-seo-foundation.md)).
- **Last ships:** 6 Dec: the share card endpoint and hero redraw (#907), the app share sheet (#908), the app search
  route (#910), the native Search screen (#909) and the same-desk keys migration (#911, `728048f1`, red lane), each on
  the owner's own "ship it" in the Desk ([report](evidence/2026-12-06-release-907-911.md), which also lists #906 and
  records the #909 gate slip). Rollback target `948d2815` (for #911). The native changes reach users only with the
  owner's next TestFlight build. `mobile-next` has `main` merged in (`79129a62`). The round before: the native Floor
  ([report](evidence/2026-12-06-release-891-892-native-floor.md)).

## Passed on the physical iPhone (owner's iPhone 13)

Recorded in the [21 Nov native handoff](handoffs/NATIVE-IOS-HANDOFF-2026-11-21.md) and release reports
[#784](evidence/2026-11-26-release-784-native-ios-app.md), [#785](evidence/2026-11-26-release-785-native-terms.md),
[#786](evidence/2026-11-26-release-786-native-look.md), [#788](evidence/2026-11-26-release-788-native-icon.md),
[#794](evidence/2026-11-26-release-794-native-receipts.md):

- email and password sign-in, six-digit two-step sign-in, session kept across a restart, sign-out stays signed out;
- Floor refresh online, an honest offline error, recovery without losing the session;
- a test track played and advanced after Keep and after Not for me;
- background playback with the screen locked, lock-screen play and pause, Siri interruption handled after a fix;
- the native Listened route: after the 21 Nov hotfix the sender's receipt moved from Delivered to **Listened**;
- terms for an account that had already accepted, the new look, the app icon, the Sent list and a receipt.

**Not proved on the phone:** everything merged after 26 Nov: the tab bar, Floor home, Queue card and swipe, Prepare,
Send, sign-up, log-out confirm. Since then the owner has tried builds on the iPhone 17 simulator (production-pointed),
not on the phone. Before beta sign-off, repeat these on the iPhone 13, with the accessibility pass.

## Implemented, not yet verified or not yet shipped

| Work | State | What it still needs |
| --- | --- | --- |
| Floor catch-up list (#873, owner's pick B), head `dab5744b` | Draft. `main` merged in. Swift tests 218/218. Safety clear and GitHub checks green at `dab5744b`. | iPhone 17 install and night/day renders, Sam's look-only check, the owner's try, his own "ship it 873" in the Desk. Rollback `40b18cb9`. |
| Queue card shows the sender's message (#872; API in #869 is live) | Draft, paused | Merge `main` in, Safety re-clear, install, owner's try |
| App share card route (board #346, for BUILD's native ShareCard #347; branch `backend/v1-share-card`, base `634ce1f0`) | Committed locally, not pushed. `GET /api/v1/share-card` (link or own active callout, story or square, `theme=night|day`, bearer only), redrawn to the owner's full-bleed hero card (6 Dec); the website card got the same look in Night. Card, v1 and route tests 63/63, typecheck, lint passed | Safety re-clears the exact head; owner pushes; Safety review (new API surface); full npm test and e2e on the hub's slot; owner's try with the native card, then "ship it" (yellow lane) |
| Site lock shown while off after a server pause (Safety ask, 6 Dec; branch `backend/site-gate-stale-read`) | Fixed and pushed. Prod logged "site_lock read timed out" about 26 ms into requests in lhr1: a request joined a read started before Vercel paused the idle server, whose 6 s timer had already passed. `freshRead()` now never joins a read older than its timeout, and only the current read writes the memory. Still fails closed. Test fails on the old code, passes on the new. npm test 1383/1383 | Safety review of the head, CI, owner's "ship it" in the Desk (green lane: bug fix) |
| Site lock shown while off on a slow database wake (Safety P2, 7 Dec; board #397; branch `backend/site-gate-cold-read`; owner chose "longer first read", fail closed kept) | Built: a read with no recent good read behind it waits up to 12 s (`LOCK_COLD_READ_TIMEOUT_MS`) instead of 6 s; the normal wait returns after a good read; concurrent requests share one read; a joined read is judged by its own timeout. Tests in `tests/site-lock.test.ts` | Safety review, npm test and e2e on the exact head, "ship it" in the Desk |
| Site lock false failure after a frozen read (Safety P2 then P3, 7 Dec; board #403; branch `backend/site-gate-frozen-read`) | Built. After #931, prod logged two "keeping the site locked" timeouts on /api/health 46 ms into the request: a read frozen with its server fired its timer on wake, and the failure was cached for 1.5 s. A read that fails more than `LOCK_FROZEN_SLACK_MS` (2 s) past its timeout now still locks its caller but isn't cached, and is counted and logged at info. A read that fails on time is still cached. Tests in `tests/site-lock.test.ts` | Live (#935, merge 40a59419) |
| Send from Projects, server (board #398, red lane; Safety design clear 7 Dec; branch `backend/send-links`, local only: it adds migration 0165) | Built behind the `music_links` switch (off) with `music_links_paused` for incidents: owner create, list, extend, cancel under /api/v1/music-links; recipient open, play, audio, cover and download under /api/listen; nightly purge of play records (3 days) and ended links (90 days). Tests in `tests/music-links.test.ts` | Safety review of the exact head, npm test and e2e in a hub slot, the owner's red-lane yes before any push, then the page PR. Both periods approved by the owner (7 Dec); privacy page is Desk board #326, ships with or after |
| Projects uploads never pass the virus check (Safety P2, 7 Dec; branch `backend/scan-library-key`) | Fixed on the branch: the scanner accepts `library/` keys, and a 400 from it counts as a try for that file, so a held upload can't wake the scanner every batch forever. 9 Projects uploads are held in production | Owner redeploys the scanner first, then the app ships (the other order would use up the 9 uploads' tries and delete them); Safety review, CI, "ship it" in the Desk |
| Guards so a stuck virus check can't go unnoticed (owner yes, 7 Dec; branch `backend/scan-guards`; #927 live 7 Dec) | Built: urgent admin alert when an upload is held over an hour (once per 6 h) or the scanner answers "Bad key", each also a Sentry error (tags: alert key, folder prefix only); the stuck alert names a spent site-wide or sender scan budget; the e2e fake scanner uses the real key rule; new e2e uploads to Projects | PR open; Safety review, full npm test and e2e, "ship it" in the Desk |
| Scanner holds never expire (owner option 1, 8 Dec; branch `build/scanner-hold-no-expiry`) | Draft PR #959: an upload held because the scanner is asleep, down, too slow or erroring (`uploads.held_reason` "scanner", additive migration 0167) is rescanned every batch and runs out only at the 30-day backstop (`HELD_SCANNER_MAX`, from when the upload started, `created_at`, so scanner/budget switches can't push it back; owner 8 Dec); held tracks keep their desk slots (owner 4a, test in open-capacity); unanswered scanner calls are refunded so an outage never spends the scan budget (Safety P2); budget holds still expire after 24 h, "file" still refused after 3 tries; the abandoned-upload sweep and the claim no longer drop old scanner holds. Safety HOLD fixes (8 Dec, local commit): the hard 30 days now covers every reason; the queue never stops on one file (longest-untried first, `held_last_try`; a 5xx or no verdict backs that file off, `held_misses`, while a scanner that never answers still stops the run after one wait); hold written before the refund; the batch wake-up is refunded after a refusal before any scan; an asleep re-hold keeps an earlier reason; expiry skips live claims. Second Safety HOLD: a 502 "Scan failed" counts against the file only for NoSuchKey/NotFound; AccessDenied, clamd or socket errors stay scanner holds (the scanner code itself is unchanged). Third Safety HOLD: a 400 "Bad key" is a scanner hold too (refunded, no try, backed off, incident kept); a non-file 502 also backs that file off so it can't stop every run; the due list skips expired rows; tests for a failing file ahead of a clean one and for an expired row under a live claim surviving the batch and the sweep | 0167 is on the preview DB (pushed earlier). Migration 0168 (`held_last_try`, `held_misses`) approved by the owner and pushed (on preview); then Safety, fresh e2e; legal: privacy page states no retention for held uploads (owner to decide) |
| App cover-art upload for callouts and projects (board #385, branch `backend/v1-cover-upload`) | Pushed, draft PR. POST/DELETE on `/api/v1/collections/:id/art` and `/api/v1/projects/:id/art`, through the website's own steps (`src/lib/cover-upload.ts`); npm test 1391/1391 | Safety, e2e covering the website cover upload too, BUILD's picker, owner's try, "ship it" in the Desk |
| App project folders (board #375, #382; branch `backend/v1-project-folders`) | Built: list adds `folders` and `folderId`, `POST /api/v1/project-folders`, `PATCH /api/v1/projects/:id` (rename, move), blank name gets `FloorTest Project NN`. No migration | Safety review, e2e on the hub's slot, owner's try, "ship it" in the Desk (yellow lane) |
| Admin Jobs card fix (board #238; branch `backend/jobs-card-held`) | Built: card state and "Last run" from the latest run (empty runs included) with each job's own late window (1 h for the virus check and email queue, 26 h daily), so a healthy virus check no longer shows a false "Late"; the virus-check card shows uploads waiting and the oldest age. Visible admin change: owner tries it before ship. Tests `tests/admin-jobs-card.test.ts`. |
| Native Settings 1 to 10 (#852 to #864, incl. profile picture, Delete account, edit names) | Drafts, stacked | Next in the owner's order after the Floor; each needs Safety, a try and "ship it" |
| Native Collections (#809, #858 Sleeve), player session (#838), signed-out edge-swipe back (#836) | Drafts | Merge current `main` into each branch (no rebase or force-push), then the same gates |
| StoreKit test config (#705), desktop app plan (#700) | Drafts | Owner's order; not in the current native order |
| Scanner idle stop (#798) | Open | Owner's call; production infrastructure |
| Dependency bumps (#874 to #876, #878, Dependabot) | Open | See risks: all dev-only; owner picks when |

## Floor and Queue: built versus proposed

**Floor (built and in progress):** the native Floor is a catch-up list (owner, 30 Nov; titles only, owner 2 Dec):
date, greeting, one line counting what's below, then up to four rows: new tracks to hear (under a week old), waiting
over a week (a track over a week counts only here, owner's answer during the #873 try), the callout closing soonest
(within 7 days), and kept tracks ready for your set (opens Prepare). Empty rows are left out; with none, "Nothing
waiting. You're caught up." This list is in #873, not yet on `main`; `main` has the earlier native Floor (#865, #871). Floor stays the attention screen, not a second player or a second Queue. Detail:
[product/receiver.md](product/receiver.md), Floor.

**Queue (built on `main`):** one card per track; tap the artwork to play or pause (no autoplay); swipe right to Keep,
left for Not for me, with a pinned Keep / Not for me bar; the last decision is held for Undo and sent on the next
decision, on leaving the screen or on going to the background; the progress bar can seek, and a forward seek restarts
the listen clock so skipped audio does not earn Listened; drags that start on the progress bar or play button never
decide.

**Queue (proposed by the owner with Codex, 30 Nov to 3 Dec; not approved to build):** a decision space for music.
Phone: the decision card plus Previous / Play-Pause / Next, a draggable progress bar, and an **Up next** list under
the card; navigation never records a verdict; an undecided track just stays waiting; after a pass, "N still need a
decision" with Review undecided or Finish for now; Download and Undo offered after Keep. Desktop: a decision playlist
with a fixed track panel. Concepts: [rollout/queue-concepts/](rollout/queue-concepts/). Full text:
[floor-flow-handoff-2026-11-30.md](floor-flow-handoff-2026-11-30.md).

Gap from built to proposed: Previous and Next, Up next rows, end-of-pass summary, Download after Keep, and the
tab bar question. **The desktop playlist is web UI and conflicts with "don't touch the web" (29 Nov)** unless the owner
means a native Mac app ([desktop plan, #700](https://github.com/captainhuncho/floortest/pull/700), draft).

**Queue and Prepare stay separate:** Queue listens and decides; Prepare organises kept tracks, downloads crates and
marks Played out. Download is never a third verdict, and Downloaded stays sender-visible.

## Owner decisions in force

- Native first; order as above; shipping pause; release words only in the Desk ("ship it N" alone, one per merge).
- Floor catch-up list, titles only, rows at least 60 pt, the over-a-week counting rule.
- Keep / Not for me stays private; receipts keep their meanings; the server alone earns Listened.
- Stem transfer is shelved for beta; Request stems goes through a private relay.
- Accessibility sign-off waits until the native app is assembled, then a full VoiceOver, Dynamic Type, Reduce Motion and
  device pass.
- App Store, in-app purchases, push and the store listing come only after the owner says the prototype works
  ([goal.md](goal.md)).
- Legal wording is the owner's and the lawyer's. Agents never edit legal pages.

## Security and release gates

- Branch per change, PR into `main`, never a push to `main`, never a PR from `mobile-next` into `main`, never force-push
  or `--no-verify`. `main` is production.
- Before READY: CI green (typecheck, lint, tests, `npm run audit:prod`, `npm run check:perms`), `CLEAN` against `main`,
  Safety's own clear of the exact head sha (a new sha voids it), e2e on port 3000 when sending, review, downloads,
  receipts, sign-in or build tooling change (native-only changes are exempt).
- Whichever PR ships second merges `main` in with a normal merge commit and gets a Safety re-clear.
- The Desk merges only on the owner's own "ship it N" typed in the Desk, then merges `main` into `mobile-next`.
- One release report per release in `docs/evidence/` (docs-evidence-only releases are listed in the next report).
- Simulator and internal builds point at production: agents may launch, screenshot, change tabs and toggle appearance,
  but never drag, swipe or tap decision controls, rows or cards.
- Recovery and smoke (Safety, 5 Dec): restore drill passed on the 5 Dec 03:30 backup, 65 of 65 tables (next due by
  4 Jan 2027, `docs/operations.md`). `scripts/smoke.ts` was rewritten for today's send rules; on the preview it passes
  health, the receiver page and the code gate, and skips the send itself (the preview has no email key). A full send
  runs locally with a stand-in inbox (`SMOKE_MAIL_URL`). The drill report is `docs/evidence/2026-12-05-restore-drill.md` (#897, `ed980043`).
- No secrets, tokens, receipt links, private links or production data in Git, docs, logs, screenshots or chat. No
  production database, production log or production env reads by agents. Signing, bundle IDs and entitlements are the
  owner's.

## Open bugs, risks and unresolved decisions

1. **Release reports missing:** cleared 4 Dec. #804 and #829 to #871 are in the
   [catch-up report](evidence/2026-12-04-release-829-871-catch-up.md) (#881), #877 and #879 in their
   [report](evidence/2026-12-04-release-877-879-glob-pin-project-handoff.md) (#880). N1 in [06-plan.md](06-plan.md) is done.
2. **Test builds have no non-production target** (board #276): every simulator try runs against live data.
3. **Tab bar covers the lower Prepare rows** (board #279); owner to schedule.
4. **Download crate button is lime** against the colour rule (board #278); owner to schedule.
5. **Played out has no undo** (board #271); owner's decision.
6. **An accidental Keep** of one track during a try: keep or un-keep is the owner's call.
7. **Simulator uninstall list** (board #266): uninstalling counts as a deletion and waits for the owner's yes.
8. **Dependabot: 22 alerts on `main`, all development scope** (Safety, 3 Dec, P3): none reach the site or the app. Fix
   is one lockfile PR plus a choice on the remaining wrapper `tar` alerts (an override or a dated dev-only exception).
   The owner picks when and which. Details stay private.
9. **Specs referenced by native code are not in the repo:** `floor-queue-spec.md` and `nothing-hidden-changes.md`
   (named in `QueueView.swift` and `QueueCard.swift` comments). Add them under `docs/rollout/` or repoint the
   comments to [product/receiver.md](product/receiver.md).
10. **Queue proposal decisions still open:** hide the tab bar only inside a focused review, or keep it; autoplay the
    next track after a verdict; Undo length (today: until the next decision); whether the desktop playlist waits for a
    native Mac app.
11. **Pre-launch gates still open** (owned by [06-plan.md](06-plan.md)): the five-person pre-beta (B0); a recorded Neon
    point-in-time restore into an isolated branch; the external pentest; least-privilege R2 tokens and retiring the
    temporary migration token; the final accessibility and device pass; App Store metadata, privacy labels, Sign in
    with Apple, push and purchase checks before any submission.
12. **Codex's uncommitted work** (this draft's first version plus small edits to `AGENTS.md`, `docs/06-plan.md` and
    `docs/6. AGENTS.md`) sits in a Codex worktree on the stale branch `release/neon-ops-live` (424 commits behind
    `main`). This reconciliation carried it forward; that worktree should not be committed as it is.

The numbered list above is a snapshot of current risk, not a second implementation checklist. Every durable action is
owned by B0–B11 or N1–N8 in [06-plan.md](06-plan.md); board numbers retain the smaller operational tasks.

## Next exact action

- **Ted (hub):** GitHub checks on `dab5744b` are green. When BUILD reports the iPhone 17 install and renders, run Sam's
  look-only check and send READY TO TRY for the Floor catch-up list to the Desk. Keep the board
  current, including #276 to #281.
- **Claude BUILD:** finish the iPhone 17 install at `dab5744b` and the night/day render on the render simulator (each
  command is approved by the owner first). Then the queue card message (#872): merge `main` in, push, ask Safety.
- **Claude SAFETY:** stand by to re-clear any new head; review the dev-dependency PR when the owner orders it.
- **Claude Desk:** bring the catch-up list to the owner for his try; on his own "ship it 873", merge and merge `main`
  into `mobile-next`. The missing release reports are written (risk 1 cleared).
- **Codex:** work only through pull requests from your own branches off `main` (owner, 4 Dec; `docs/working.md` rule 19):
  no pushes to `mobile-next` and no merges into `main`. Open a pull request for the "After you send a track" page
  (`6477e027`, on `mobile-next` only). Do not implement the Queue proposal yet. First write the change-impact list from the built Queue (above)
  to the proposal, and put the four open choices (risk 10) to the owner. Leave the stale `release/neon-ops-live`
  worktree uncommitted.
- **Forza team:** none assigned in the repo or on the board today. Start from this page, `06-plan.md` and the owner's
  latest order; take nothing outside that order.
- **Owner:** try the Floor catch-up list when the Desk says it is ready; choose when the dev-only dependency fix runs;
  answer the Queue proposal choices.

## Working agreement for multiple agents

- Confirm the checkout (`git rev-parse --show-toplevel`) and announce the file or area before editing shared work.
- One agent owns a file at a time. Never edit where another session has uncommitted work.
- Read new commits before continuing. Keep implementation facts in the detailed docs; this page holds the baton only.
- No AI signatures or co-author trailers. The owner is the author.
- Codex works only through pull requests from its own branches: no pushes to `mobile-next` and no merges into `main`
  (owner, 4 Dec; `docs/working.md` rule 19).

## Baton template

```text
Objective:
Branch and commit:
Preview or device build:
Changed:
Verified:
Not verified:
Risks or regressions:
Owner decisions needed:
Next exact action:
```
