# Release: #749 Ops side panel counts and #750 code emails, plus #752 (25 Nov 2026)

Two code releases on the owner's words in the Desk, written up together to save deploys during the Vercel throttle
(board #61).

- **#749, Ops side panel counts** (Backend, `backend/ops-panel-more`, lane:standard): the ops side panel and Overview
  now count four more waiting kinds: new feedback, the waitlist, moderation and refused uploads. Permission gates match
  the pages; queries are fixed and capped. No migration, no new packages. The owner said "try it #749" (on the test
  link from `c8cc91bb`), then "ship it #749".
- **#750, code emails** (Build, `build/code-email-autofill`, lane:standard, board #49): the owner's iPhone test found
  "From Mail" AutoFill offered the word "FloorTest" instead of the code. Code emails now lead the subject with the code
  ("123456 is your FloorTest sign-in code"). Codes stay masked in the outbox and incidents. The code is now visible on
  the lock screen: the owner accepted that in the Desk ("1, accept the code in the subject"), recorded in SECURITY.md.
  Bug fix: no test-link step (previews send no email). The owner said "ship it #750".

| Item | #749 | #750 |
|---|---|---|
| Head | `13e56de2` | `f66cf31b` |
| Merge commit | `9917f7e4` | `7d22871a` |
| Production deploy | `dpl_CkyLW1Px2uipgF8dKWhnPBPucv3A`, ready | `dpl_Fyyf8hEEUDq7RnsunAXornHodGwT`, ready |
| Rollback target | `dpl_F5zJB94ySSgcNkbCqMbrti2w1h6g` (`a1f55993`, #747) | `dpl_CkyLW1Px2uipgF8dKWhnPBPucv3A` (`9917f7e4`, #749) |

## Checks
| Check | Commit | Result |
|---|---|---|
| CI: checks (runs `audit:prod`), CodeQL (Analyze), dependency-review, Vercel | `13e56de2`, `f66cf31b` | all green; GitHub CLEAN, not drafts |
| Unit, typecheck, lint, check:perms, audit:prod | both heads | passed (1112/1112 for #749; #750 1112/1113, a two-factor sessions test flaked under load and passed alone 2/2) |
| e2e #749 | `782073f2` (same app code) then `13e56de2` | full run 131 passed, 4 failed, 1 skipped; after a test-only fix, the 4 specs reran on `13e56de2`: 6/6 passed (Safety ruling: the targeted rerun is the gate) |
| e2e #750 | `f66cf31b` | full run 134 passed, 1 failed (getting-started tour race), 1 skipped; whole getting-started.spec.ts rerun: 2/2 passed (Safety ruling) |
| Safety review | `13e56de2`, `f66cf31b` | #749: cleared on `13e56de2`. #750: Safety's conditional ruling on `f66cf31b` (whole getting-started.spec.ts rerun on the exact head and CI/CodeQL green), conditions met. Merges #749 `9917f7e4`, #750 `7d22871a` and #752 `fa9f2873` verified by Safety (parents, tree equals merge-tree, ls-remote) |
| Health `/api/health`, `/`, `/login`, `/signup` | production, after each merge | 200, 200, 200, 200 |

## After the merges
`main` merged into `mobile-next` as `d7f94ff6` (#749), `41c465d3` (#750) and `2c355220` (#752); the test link is
repointed to `dpl_CZZTuFueCFbbrQho6FSYhASmKjrW`.

## Other releases since the last code report
- #748, report for #747 and #746: merge `65eb8507`.
- #752, docs for the two Firewall rules the owner added on 25 Nov: merge `fa9f2873`, deploy
  `dpl_3dj3E3Lw8GTdepJLM2QrKeNfoDeK`, health 200. It replaces #751, which is not merged.

## Live versus unfinished
Live: ops side panel counts for feedback, waitlist, moderation and refused uploads; code emails with the code first in
the subject. Unfinished: the owner's iPhone retest of "From Mail" (Safari and the app, board #49).
