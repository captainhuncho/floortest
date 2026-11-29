# Release 26 Nov 2026: native iPhone app Terms screen (#785)

## What went live

| PR | What | Head | Merge | Production deploy |
|---|---|---|---|---|
| #785 | The native iPhone app shows the Terms screen before it opens when the account hasn't accepted the current Terms; ticking them lets the person in. Five files in `mobile/native-ios/` (`TermsView.swift`, `APIClient.swift`, the app entry, the Xcode project and `TermsFlowTests.swift`). No server change and no change to the website build (BUILD, lane:standard) | `c6791c3b` | `24175600` | `dpl_BUKG7Fw7asCZAP4JC4QdE3pk9B8i` |
| #789 | Release report for #784 (evidence only) | `00a52b42` | `e93e4e53` | `dpl_g8TNm9e7VPiJTnbqDctyWmnBJUdL` |

Owner words, typed in the Desk: "try it #785, native Terms screen on my phone"; "yes to both checks, a"; "ship it #789"; "ship it #785" (typed again after the PR was retargeted to main; earlier words while it was stacked or CI was running were not acted on).

## Checks

| Check | #785 |
|---|---|
| Safety | CLEAR on `c6791c3b`, on main after the retarget; P3 (c), label drift, open for before TestFlight (board #119) |
| Hub | READY on `c6791c3b` |
| swift test | 18/18 (BUILD and Safety); covers the not-yet-accepted path (403 to the screen, 409, 503) |
| Owner phone check | iPhone 13, internal build at `c6791c3b`: an account that had already accepted went straight in. The not-yet-accepted path was not tried on a phone: every account accepts at sign-up, so it shows only when the Terms change; covered by the tests |
| CI `checks` | passed (a base change does not start ci.yml; started by hand and by a close and reopen) |
| e2e | not needed: no web change |
| dependency-review, CodeQL | failed: the private-repo limit (board #98), not findings; merged on the owner's word after the Desk named both reds |
| Live health after merge | `/api/health`, `/`, `/login`, `/signup` all 200 |

## What is live and what isn't

- On main: the native Terms screen. Nothing on the website changed.
- Not in the store: internal build on the owner's phone only ([goal.md](../goal.md)).
- Still to ship: the site look (#786) and the icon (#788).

mobile-next: `ce627c6b` (holds `24175600` and the desktop List try-it `965acfa8`), preview `dpl_AKFaSoKDyg8F9eWY4Cw3pNCzopdH`, test link repointed.
Rollback target: production deploy `dpl_g8TNm9e7VPiJTnbqDctyWmnBJUdL` (merge `e93e4e53`, Vercel Instant Rollback), or a revert PR.
