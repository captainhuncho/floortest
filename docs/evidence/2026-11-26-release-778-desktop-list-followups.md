# Release 26 Nov 2026: desktop List follow-ups (#778)

## What went live

| PR | What | Head | Merge | Production deploy |
|---|---|---|---|---|
| #778 | "Open full review" from the desktop List now opens the Queue at its top, so "Back to the List" is on screen, not under the top bar. The row "More about" button stays 36px with a mouse and 44px on touch, as `docs/04-design.md` says (owner, 26 Nov). Files: `src/app/dashboard/list/ListRows.tsx`, `e2e/desktop-list.spec.ts`, `docs/product/receiver.md` (BUILD, lane:standard) | `426b0b44` | `e4dc4886` | `dpl_9qbgbZNcoziYyjJpKyEBpxQ5Fi7P` |
| #781 | Release report for #780 (evidence only) | `3812f6ec` | `e28ab7b1` | `dpl_9RxYbtqBo1AoGtQmBFEDsrXUGNof` |

Owner words, typed in the Desk: "try it #778" (earlier), "ship it #781", then "ship it #778".

## Checks

| Check | #778 |
|---|---|
| Safety | CLEAR on `426b0b44` (a merge of main `417e12fa` into `732a8992`) |
| Hub | READY on `426b0b44` |
| typecheck, lint | pass, 0 errors (5 existing warnings), on `732a8992` |
| npm test | passed after the main merge brought in #780's test fix |
| check:perms, audit:prod | pass |
| e2e | `e2e/desktop-list.spec.ts` 3/3 on `732a8992`. Full suite on the earlier head `03845b9a`: 137 passed, 1 failed (`e2e/terms-tick.spec.ts`, 15/15 rerun alone), 1 skipped; `732a8992` differs only by one class put back to main's. Safety judged no new full run needed |
| Owner try | on the test link (`mobile-next`, try-it merge `17d35ba2`); Sam's click-through PASS |
| CI `checks` | passed |
| dependency-review, CodeQL | failed: the private-repo limit (board #98), not findings; merged on the owner's word after the Desk named both reds |
| Live health after merge | `/api/health`, `/`, `/login`, `/signup` all 200 |

## What is live and what isn't

- Live: the full review opening at its top from the desktop List.
- Not checked: Safari, Firefox and real phones for this change.

mobile-next: `e487e30e` (holds `e4dc4886` and the desktop List try-it `965acfa8`), preview `dpl_6Y6uuBBEW5r8XqmwQMbrWYZZQwfW`, test link repointed.
Rollback target: production deploy `dpl_9RxYbtqBo1AoGtQmBFEDsrXUGNof` (merge `e28ab7b1`, Vercel Instant Rollback), or a revert PR.
