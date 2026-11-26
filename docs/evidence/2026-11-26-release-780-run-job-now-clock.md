# Release 26 Nov 2026: run-job-now test clock fix (#780)

## What went live

| PR | What | Head | Merge | Production deploy |
|---|---|---|---|---|
| #780 | Pins the clock in `tests/run-job-now.test.ts`, which began failing on every PR and on main from about 05:40 UTC on 26 Nov (a time bomb in the test, not in the product). `recordRun` in `src/lib/cron.ts` now reports a failed write as `false`. No behaviour change for users (BACKEND, board #102, lane:standard) | `dba20099` | `417e12fa` | `dpl_3UR4YHjJGqWVNCAEsR7A39WGf1T4` |
| #777 | Release report for #772 (evidence only) | `c5224d84` | `5146eaf9` | `dpl_CVkQSJpTEmYefKWDaeUuskJ8EYit` |
| #776 | Release reports for #769 and #770 (evidence only) | `79f4885a` | `0fbae68b` | `dpl_9SuqfsTeowDzNqkWZZQSSzkn9iXk` |
| #779 | Release report for #775 (evidence only) | `0113309b` | `bf755080` | `dpl_2mqbvR6b9epLk7EiCQRe3tYuKgGW` |

Owner words, typed in the Desk: "ship it #777", "ship it #776", "ship it #779" (sent twice; the first was refused by the merge guard because a second message arrived in the same turn), then "ship it #780".

## Checks

| Check | #780 |
|---|---|
| Safety | CLEAR on `dba20099` |
| typecheck, lint | pass, 0 errors |
| npm test | 1116/1116 |
| check:perms, audit:prod | pass |
| e2e (full, this head) | 138 passed, 0 failed, 1 skipped |
| CI `checks` | passed |
| dependency-review, CodeQL | failed: the private-repo limit (board #98), not findings; merged on the owner's word after the Desk named both reds |
| Live health after merge | `/api/health`, `/`, `/login`, `/signup` all 200 |

## What is live and what isn't

- Live: the pinned test clock and `recordRun`'s return value. Nothing on the site changed.
- Effect: CI `npm test` stops failing on this test for every PR once each PR's checks run against the new main.
- Not done here: running the full e2e suite in CI. The free Actions minutes for the private repo ran out on 28 Oct (October's allowance); the current CI jobs run, but a 25 to 35 minute e2e job would need paid minutes or a plan, which waits on the owner (board #109).

mobile-next: `2c7ecd6e` (holds `417e12fa`, the desktop List try-it `965acfa8` and the #778 try-it `732a8992`), preview `dpl_Gqo6o19LLz9WviQvtyt48HwquZdg`, test link repointed.
Rollback target: production deploy `dpl_2mqbvR6b9epLk7EiCQRe3tYuKgGW` (merge `bf755080`, Vercel Instant Rollback), or a revert PR.
