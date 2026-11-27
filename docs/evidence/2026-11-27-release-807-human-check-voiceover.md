# Release 27 Nov 2026: native welcome VoiceOver fix (#810) and the app's human check page (#807)

## What went live

| PR | What | Head | Merge | Production deploy |
|---|---|---|---|---|
| #810 | Native iPhone app: on the welcome story, VoiceOver moves to the new words after Next and Skip. `WelcomeView.swift` only (BUILD, lane:standard) | `be92db39` | `4293ef90` | `dpl_CUb7Y97N6hUCecnXLVyNR1SfgEEH` |
| #807 | Web page `/app/human-check`: the human check the iPhone app opens in a sheet; in a plain browser it says "Open this from the FloorTest app."; reserves the handle "app" (BACKEND, lane:owner) | `3d89ae68` | `6a773629` | `dpl_FsSTTyL1vXW7AKew4wX9mkcUHEuY` |

Also on main since the last report: #805, release report for #800, #801 and #803 (evidence only): merge `87c12a52`.

Owner words, typed in the Desk: "VoiceOver jumps to the new words after Next and Skip" (phone check of #810); "ship it #810"; "try it #807"; "ship it #807". The merge commit bodies do not carry these words; this report records them.

## Checks

| Check | #810 | #807 |
|---|---|---|
| Safety | CLEAR on `be92db39` | CLEAR on `3d89ae68` |
| Hub | READY on `be92db39` | READY on `3d89ae68` |
| Unit tests | Swift 30/30 (BUILD) | `npm test` 1138/1138 on `3d89ae68` (BACKEND) |
| e2e | not needed: native file only | 140 passed, 1 skipped, 0 failed on `3d89ae68` (BACKEND's slot) |
| Owner check | passed: VoiceOver on the owner's iPhone, build from `be92db39` | test link `194ede38` (mobile-next): the page showed "No check is needed right now", because the preview has no check key; the real check can only run from the app against production |
| Handle "app" free in production | not applicable | passed: one read-only lookup, owner-approved: users 0, protected names 0, handle history 0 |
| CI `checks` | passed | passed |
| dependency-review, CodeQL Analyze | failed: the private-repo limit (board #98), not findings | same |
| Live health after merge | `/api/health`, `/`, `/login`, `/signup` all 200 | same, plus `/app/human-check` 200 |
| Production check key | not applicable | site key set: the live page carries a real public site key (not a Cloudflare test key), seen from the public page only, no settings read. The secret key cannot be seen from outside: blocked until the app try below |
| Safety merge check | VERIFIED: main `4293ef90` = `87c12a52` + `be92db39`, tree `3d3d8c02` matches merge-tree | VERIFIED: main `6a773629` = `4293ef90` + `3d89ae68`, tree `961b56e9` matches merge-tree; mobile-next `aabe3d18` = `f81f8bc2` + `6a773629`, tree matches merge-tree |

## What is live and what isn't

- Live: `/app/human-check` on floortest.app. In a browser it only says to open it from the app.
- On main, not in the store: the VoiceOver fix in the native app's code. The native app is an internal build on the owner's phone only ([goal.md](../goal.md)).
- Not yet done: the native app's side of the human check, BUILD #806 (`eeb476d6`), Safety CLEAR, still a draft. The full check (and proof the secret key is set) comes with the owner's phone try of that build.

mobile-next: `aabe3d18` (holds `6a773629` and the desktop List try-it `965acfa8`), preview `dpl_3YVzhL4VERyPmg1FxrKeqUxtxWL4`, test link repointed.

## Rollback

Production deploy `dpl_CUb7Y97N6hUCecnXLVyNR1SfgEEH` (merge `4293ef90`, Vercel Instant Rollback) removes #807 alone; `dpl_2FniavfhqknSyGn56KNjJUiXTcyF` (merge `5b6b5d9b`) removes both; or a revert PR. No migration in either PR.

## Next

BUILD #806 (native human check) on the owner's phone, then its ship.
