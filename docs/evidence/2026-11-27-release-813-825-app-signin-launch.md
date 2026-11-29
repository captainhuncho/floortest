# Release 27 Nov 2026: app sign-in by emailed code, the native start and launch flow, app sign-in alerts, the app waitlist and a faster site lock (#813 to #825)

## Build

Twelve releases went to production on 27 Nov, one merge each, all on the owner's word in the Desk. Each merge is listed below with the head Safety cleared. This report is written afterwards from a branch off main `1ceec06c`, so every merge commit and deployment is known. It doesn't carry its own release.

Previous report: #812 (release report for #808 and #806, evidence only), merge `b43abc91`.

## What shipped

| PR | What | Head | Merge | Production deploy |
|---|---|---|---|---|
| #813 | Sign in to the app with an emailed code (`/api/v1/auth/code`, `/code/verify`) (BACKEND, lane:owner) | `2fc3e716` | `2648966c` | `dpl_DAyUU4FBJSFecLyfj1KPYxZm8yaM` |
| #815 | `/api/v1/me` returns `joinedAt` for the app's Welcome back screen (BACKEND) | `8cd46408` | `0d6e2faf` | `dpl_gGydMqMQK9ZjJSDdMzV4zcQVNFXL` |
| #814 | Native app: start screen with Create an account and the terms line (BUILD, lane:owner) | `ed7727bb` | `4245ee70` | `dpl_8VcdRivBCDBkdY3HvMi4pB7bAtu3` |
| #817 | Native app: sign-in choices (Apple dimmed "Soon", Email, Sign in with a code, Passkey dimmed "Phase 2"; Google hidden) and the authenticator step (BUILD) | `0c5f3a2b` | `67b3fd19` | `dpl_EfrtbH89sdFsNYdeuPHWAnih998A` |
| #818 | Native app: sign in with an emailed code (BUILD) | `49ab5ca6` | `4aab0f6d` | `dpl_Fe9z1r8axDPtVAM4VVizg8WhwBDj` |
| #819 | The human-check page says when the check fails (BACKEND) | `26c3afd1` | `8c8e5774` | `dpl_Azfx72oJAmoiyU5UCkKzX2FqSrWt` |
| #820 | Site lock answers from its last read while it refreshes in the background, which fixes slow page loads (BACKEND) | `98d574e0` | `71e0f51e` | `dpl_87EMzcfbVPq8vczT7tYzdjrzpRHa` |
| #822 | App sign-ins send the "New sign-in to FloorTest" alert email, labelled "FloorTest app" (BACKEND) | `868d4352` | `6b573ba1` | `dpl_Hb3bwRbf5sRZ4h11W3awDo5o7WNb` |
| #823 | No app sign-in code email for a deleted or suspended account; the answer is the same either way (BACKEND) | `d4189c48` | `f20311a8` | `dpl_CYooKoNNGF3Ckun1a1rByMsgF5DB` |
| #821 | Native app launch flow: a saved sign-in opens the Floor, signed out opens the Start screen, Welcome back shows once after sign-in, and the story shows only on Create an account. Floor skeleton after 300 ms, one cross-fade per move, Reduce Motion respected. 12 native files (BUILD) | `4285ddfe` | `35cb6d8f` | `dpl_Gye8D5BZh4epZrgp19QkGQezAHnF` |
| #825 | Join the waitlist from the app: the `/api/v1/waitlist` server route; the native form comes later (BACKEND) | `cf0602f6` | `2dedc03b` | `dpl_EC9hH9DXG6xVdFLVhPVZDJQ65jJk` |
| #824 | Test: sign-up answers a taken link name the same for every email. One test and one line in docs/14 (BACKEND, lane:auto) | `af9de66d` | `1ceec06c` | `dpl_52uN4VWYmmH4w6JuHMaH33VHU8Fq` |

Owner words, typed in the Desk:
- "ship it #815", "try it #814", "ship it #817", "ship it #818", "ship it #819", "ship it #820", "ship it #822", "ship it #823", "ship it #821", "ship it #825", "ship it #824".
- Phone tries of the native sign-in builds (#814, #817, #818): "the log-in works, done trying"; "signed in with codes and it landed on the floor".
- Phone tries of #821: "this is good to go for now" (launch flow at `534130d8`); "loads fast" (skeleton at `4285ddfe`).
- For #822: "run e2e ... then put it on the test link".
- Refused, not acted on: "ship it 817" and the first "ship it #824", both sent while the PR was still a draft; the first "ship it #818", sent before Safety and READY. Each was merged only after the owner repeated it.
- #813's ship word was given before the record this report draws on. The merge happened in the Desk on the owner's word, per the merge rule.

## Checks

| Check | Result |
|---|---|
| Safety | passed: CLEAR on each exact head above before its merge |
| Hub | passed: READY on each exact head before its merge |
| e2e | passed: #822 140 passed, 1 skipped, 0 failed on `868d4352` (Desk slot); #823 140/1/0 on `d4189c48` (Desk slot); #825 140/1/0 on `cf0602f6` (BACKEND's slot, before the merge, per Safety); #820 the site-lock e2e on `98d574e0` (BACKEND). Not needed for the native-only PRs (#814, #817, #818, #821) or the test-only #824. For #813, #815 and #819, see each PR's Safety clear. |
| Native tests | passed: Swift `swift test` 74 tests on #821 (BUILD) |
| CI `checks` | passed on every head |
| CodeQL Analyze, dependency-review | failed on the earlier heads because of the private-repo limit (board #98), not findings. The owner switched code security off on 27 Nov ("treat the two scan checks as known; fix them separately"); from then on they show skipped. Board #98 is done. |
| Owner device try | passed: #814, #817, #818 and #821 on the owner's iPhone (Xcode run from a worktree at the PR head) |
| Live health after each merge | passed: `/api/health`, `/`, `/login` and `/signup` returned 200 after every deploy (Safety). The Desk's own curl returns `000` from this machine (a network quirk), so Safety's checks are the evidence. |
| Extra live checks | passed: after #820, six requests to `/` took 0.68 to 0.84 s, and X-Frame-Options DENY, the CSP and no X-Powered-By were all present. After #822 and #823, `GET` on the new routes returned 405. After #825, `GET /api/v1/waitlist` returned 405 with no CORS headers. No production sign-in or waitlist POSTs. |
| Safety merge check | passed: every main merge has two parents (the previous main and the cleared head) and a tree equal to `git merge-tree`, with no hand edits. The same holds for every main-into-mobile-next merge. |

## Status

- Live on floortest.app: app sign-in by code (#813), `joinedAt` (#815), the human-check failure message (#819), the faster site lock (#820), app sign-in alerts (#822), no code email for deleted or suspended accounts (#823), and the app waitlist route (#825).
- On main, not in the store: the native start screen, sign-in choices, code sign-in and launch flow (#814, #817, #818, #821). The native app is an internal build on the owner's phone only ([goal.md](../goal.md)).
- Not built yet:
  - Sign in with Apple and Google wait for the owner's Apple Developer account (board #162).
  - The dimmed placeholder rows are to be hidden before any App Store build.
  - The Welcome back screen redesign (board #164).
  - Onboarding for new people (board #165): in-app sign-up behind `open_signup`, and the native waitlist form on #825.
- Behaviour change to know: a site-lock flip now takes up to 30 s to reach other running servers (about 5 s before). A failed read lasting more than 30 s locks the site. The flip is still immediate on the server where it was made.
- Closed without merging: #816 (Welcome back on a cold launch), replaced by #821. Closed on the owner's word; branch kept.

mobile-next: `9474434f` (holds `1ceec06c` and the desktop List try-it `965acfa8`), preview `dpl_2LzzyCvGFVKqFHDYb3v7bK8m3m3C`, test link repointed. Safety verified it.

## Rollback

- Vercel Instant Rollback to any earlier production deploy in the table. `dpl_EC9hH9DXG6xVdFLVhPVZDJQ65jJk` (merge `2dedc03b`) is the code just before #824, which changes no runtime.
- Or a revert PR.
- No migration in any of these PRs.
- Rolling back past #820 brings the slow page loads back.

## Next

The native waitlist form and in-app sign-up (BUILD), then the Collections screen (#809) and the menu bar (#804).
