# Release 26 Nov 2026: native iPhone app site look (#786) and the native onboarding goal (#791)

## What went live

| PR | What | Head | Merge | Production deploy |
|---|---|---|---|---|
| #786 | The native iPhone app takes the site's look, night and day: colours and type from `DESIGN.md` in a new `Theme.swift`, applied to sign-in and the Terms screen. Six files in `mobile/native-ios/`. No server change and no change to the website build (BUILD, lane:standard) | `9c39d4cf` | `8199ca97` | `dpl_9aaxH8UQ8RcgXTJQEg6YtVaxrb8k` |
| #791 | Goal doc: native onboarding after sign-in (welcome story, desk link, Getting started), on the owner's "goal ok" (docs only) | `d8480a49` | `df6c0b60` | `dpl_22R5SVxrbQ3cazGnEk4awsHnXSBK` |
| #790 | Release report for #785 (evidence only) | `9d5881d1` | `905d5ae1` | `dpl_GCW8MofrDzpdEWEYDvCL14LTBKXz` |

Owner words, typed in the Desk: "try it #786, native app look on my phone"; "the new look passed"; "goal ok" (onboarding); "ship it #790"; "ship it #791"; "ship it #786" (earlier words while #786 was a draft or stacked were not acted on).

## Checks

| Check | #786 | #791 |
|---|---|---|
| Safety | CLEAR on `9c39d4cf`, on main after the retarget | CLEAR on `d8480a49` |
| Hub | READY on `9c39d4cf` | READY on `d8480a49` |
| Owner words | "the new look passed"; "ship it #786" | "goal ok" typed in the Desk; "ship it #791" |
| swift test | passed (BUILD and Safety) | not needed: docs only |
| Owner phone check | iPhone 13, internal build: "the new look passed" | not needed |
| CI `checks` | passed | skipped: docs-only change (`docs/goal.md`), by the workflow's paths-ignore |
| e2e | not needed: no web change | not needed: docs only |
| dependency-review, CodeQL | failed: the private-repo limit (board #98), not findings; merged on the owner's word | failed: the same private-repo limit (board #98) |
| Live health after merge | `/api/health`, `/`, `/login`, `/signup` all 200 | `/api/health`, `/`, `/login`, `/signup` all 200 |

## What is live and what isn't

- On main: the native app's site look, and the goal now names native onboarding.
- Not in the store: internal build on the owner's phone only ([goal.md](../goal.md)).
- Still to ship: the app icon (#788), the server routes for Getting started (#792).

mobile-next: `d6ce1d89` (holds `8199ca97` and the desktop List try-it `965acfa8`), preview `dpl_XNhkHin8ZRGZ52ucCXgruC1vsU8A`, test link repointed.
Rollback target: production deploy `dpl_22R5SVxrbQ3cazGnEk4awsHnXSBK` (merge `df6c0b60`, Vercel Instant Rollback), or a revert PR.
