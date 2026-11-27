# Release 27 Nov 2026: waitlist invites with a "No thanks" link, and the email links that open while the site is locked (#827, #828)

## Build

Two releases went to production on 27 Nov, one merge each, both on the owner's word in the Desk. Each is listed with the head Safety cleared. This report is written afterwards from a branch off main `6b060486`.

Previous report: #826 (release report for #813 to #825, evidence only), merge `ba4ee44a`. Per the rule for evidence-only releases, #826 has no report of its own and is listed here: PR #826, merge `ba4ee44a`.

## What shipped

| PR | What | Head | Merge | Production deploy |
|---|---|---|---|---|
| #827 | Waitlist invites say someone listed the address and carry a "No thanks" link; "No thanks" deletes the waitlist entry and keeps a keyed hash of the address so it isn't added again (migration 0162, `waitlist_declined`) (BACKEND) | `ed89fb3f` | `0d8388e1` | `dpl_FD1S9XG9qmHC9QzSgGRVKRs92FYs` |
| #828 | `/waitlist/no-thanks`, `/unsubscribe` and `/newsletter/unsubscribe` answer while the coming-soon lock is on; `/newsletter/confirm` stays locked (BACKEND) | `8b9e14b3` | `6b060486` | `dpl_39MB1gaWfKP7icCkRF6vFNb96nSS` |

Owner words, typed in the Desk:
- "database change yes, push backend/waitlist-invite-wording (ed89fb3f)"; "put the waitlist invite (PR 827) on the test link after its test run passes"; "ship it #827".
- "yes, open /waitlist/no-thanks, /unsubscribe and /newsletter/unsubscribe past the coming-soon lock"; "ship it #828".
- Refused, not acted on: "ship it 828", sent before CI finished and before READY. It was merged only after the owner repeated it.

## Checks

| Check | Result |
|---|---|
| Safety | passed: CLEAR on each exact head before its merge (#827 including migration 0162) |
| Hub | passed: READY on each exact head before its merge |
| e2e | passed: #827 140 passed, 1 skipped, 0 failed, 0 flaky on `ed89fb3f` (Desk slot). #828 140/1/0/0 plus `e2e:site-lock` on `d004766e`; the only change from there to `8b9e14b3` is one unit-test file, accepted by Safety |
| Unit, lint, perms, audit | passed on #828 (BACKEND: 1208/1208 unit tests, lint, `check:perms`, `audit:prod`) |
| CI `checks` | passed on both heads. CodeQL Analyze and dependency-review show skipped (code security off since 27 Nov, board #98) |
| Owner try | #827 on the test link before ship; #828 not needed (three paths past the lock, no screen change) |
| Live health after each merge | passed: `/api/health`, `/`, `/login` and `/signup` returned 200 after both deploys (Safety). The Desk's own curl returns `000` from this machine, so Safety's checks are the evidence |
| Migration 0162 on production | passed: `waitlist_declined` exists (`email_hash` text, `created_at` bigint), RLS on with no policies, server-only (Safety, read-only check of the production database: schema only, no rows). Production DB reads by Safety are paused pending the owner's decision (board #195). |
| Site lock | partly checked live: the three opened paths show their own pages. The production lock has been off since 25 Nov, so every path is open and production can't show the others stay locked. That proof is the unit tests and `e2e:site-lock` run with the lock forced on |
| Safety merge check | passed: both main merges have two parents (the previous main and the cleared head) and a tree equal to `git merge-tree`. The same holds for the mobile-next merges `7e95c1ee` (owner's try of #827), `f4461914` and `6a127785` |

## Status

- Live on floortest.app: waitlist invite wording and the "No thanks" link (#827), and the three email links past the lock (#828).
- Waitlist invites may go out: the "No thanks" link works.
- Not built yet: waitlist retention (delete on account creation, otherwise 12 months after joining; board #169) and the privacy-policy lines for "No thanks" and retention (board #166, owner-approved text, ships after retention is live).

mobile-next: `6a127785` (holds `6b060486` and the desktop List try-it `965acfa8`), preview `dpl_2kCCfJWoF2WyqTmHWfEQFdZn8DrJ`, test link repointed. Safety verified it.

## Rollback

- Vercel Instant Rollback: `dpl_FD1S9XG9qmHC9QzSgGRVKRs92FYs` (merge `0d8388e1`) undoes #828 only; `dpl_9yCMfiXesgxnAWu23v8XRrHy1u1m` (merge `ba4ee44a`) undoes both.
- Or a revert PR.
- Migration 0162 only adds `waitlist_declined`; older code ignores it, so a code rollback is safe. Rolling back past #828 makes the "No thanks" link show Coming soon whenever the lock is on.

## Next

In-app invite sign-up (BACKEND server part, BUILD screens), the iPhone Collections screen (#809), then the waitlist form fields (#830) and waitlist retention.
