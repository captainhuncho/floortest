# Release 27 Nov 2026: app sign-up and delete-account routes (#808) and the iPhone app's human check (#806)

## What went live

| PR | What | Head | Merge | Production deploy |
|---|---|---|---|---|
| #808 | Server routes for the iPhone app: sign-up, the email-code check, and delete account; the existing-account notice at sign-up now counts against the app's email allowance, so sign-up can't be used to flood an inbox (BACKEND, lane:owner) | `ad0c717b` | `33c4b916` | `dpl_26DbK49mMeYmTfVq6EbGsoLs9XJf` |
| #806 | Native iPhone app: after too many wrong log-in tries, the human check opens in an in-app sheet and Log in tries once more. Native files only (BUILD, lane:owner) | `60213139` | `ff9d10d4` | `dpl_9bBAJRWhVy7rNGuW9xd5pGkAyx1R` |

Also on main since the last report: #811, release report for #810 and #807 (evidence only): head `6aabac9f`, merge `0f32daba`, production deploy `dpl_AxVmhm1SY9TtnSiVXEyYVoUoDJTH`.

Owner words, typed in the Desk: "ship it #811"; "ship it #808"; "try it #806"; "ship it 806". The merge commit bodies do not carry these words; this report records them.

## Checks

| Check | #808 | #806 |
|---|---|---|
| Safety | CLEAR on `ad0c717b` | CLEAR on `60213139` (Swift 40/40) |
| Hub | READY on `ad0c717b` | READY on `60213139` |
| Unit tests | `npm test` 1155/1155 on `ad0c717b` | Swift 40/40 |
| e2e | 139 passed, 1 always skipped, on `ad0c717b`; 3 failures and 1 not run under machine load 60–75, all 5 passed on re-run at load ~8 | not needed: native files only |
| Simulator proof | not applicable | passed: the live `/app/human-check` in the in-app sheet finished on its own and handed its result to the app; no log-in sent, nothing stored |
| Owner phone check | not needed: security fix | first try on `eeb476d6` failed (the check never appeared in the sheet; cause: the sheet blocked a frame the check needs; fixed in `60213139`). Try on `60213139`: blocked: the owner shipped without reporting a result. One phone try still to confirm it |
| CI `checks` | passed | passed |
| dependency-review, CodeQL Analyze | failed: the private-repo limit (board #98), not findings | same |
| Live health after merge | `/api/health`, `/`, `/login`, `/signup`, `/app/human-check` all 200; the three new app routes answer GET with 405 (POST only), as cleared; no production POSTs sent | same; no website change (diff is `mobile/native-ios` only) |
| Safety merge check | VERIFIED: main `33c4b916` = `0f32daba` + `ad0c717b`, tree `ce39721b` matches merge-tree; mobile-next `319934ec` = `fbd7a572` + `33c4b916`, tree `df63d272` matches merge-tree | VERIFIED: main `ff9d10d4` = `33c4b916` + `60213139`, tree `9ded7abe` matches merge-tree; mobile-next `428fb262` = `319934ec` + `ff9d10d4`, tree `919dbf16` matches merge-tree |

## What is live and what isn't

- Live: the app sign-up, email-code check and delete-account routes on floortest.app.
- On main, not in the store: the app's human check. The native app is an internal build on the owner's phone only ([goal.md](../goal.md)). Its result on a real phone is not yet confirmed.
- Not yet done: the app's emailed-code sign-in (server work stacked after #808, Safety CLEAR, waiting for its slot and the owner's word); the new app log-in flow (design done, owner chose 1a 2a 3a, BUILD starts with the Start screen).

mobile-next: `428fb262` (holds `ff9d10d4` and the desktop List try-it `965acfa8`), preview `dpl_Eb68r7AAceFJrCXm8WDVT63HJtbF`, test link repointed.

## Rollback

Production deploy `dpl_26DbK49mMeYmTfVq6EbGsoLs9XJf` (merge `33c4b916`, Vercel Instant Rollback) is the same website as now (#806 changed no web file); `dpl_AxVmhm1SY9TtnSiVXEyYVoUoDJTH` (merge `0f32daba`) removes the #808 routes; or a revert PR. No migration in either PR.

## Next

The owner's phone try of the app's human check, then BUILD's Start screen.
