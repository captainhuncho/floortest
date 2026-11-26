# Release 26 Nov 2026: desktop shows the review queue as a List (#772)

## What went live

| PR | What | Head | Merge | Production deploy |
|---|---|---|---|---|
| #772 | Review queue on desktop (1024px and wider) shows the List only, with a callout head for the opened track; Queue links open that track's row; "Open full review" leads to the full card with "Back to the List". Below 1024px the review card is unchanged. 21 files, +465/-29, no migration, no new package (Queue D session, lane:standard) | `ca503f6d` | `7f4430ec` | `dpl_BvZtf4iFjKauzSYFg4jTGG6YeeRA` |

Owner words, typed in the Desk: "try it desktop list", then "ship it #772". The try ran on mobile-next `965acfa8` (merge of `ca503f6d` with mobile-next, three e2e conflicts resolved; Safety verified).

## Checks

| Check | #772 |
|---|---|
| Safety | CLEAR on `ca503f6d`; try-it merge `965acfa8` verified |
| checks, CodeQL, Analyze, dependency-review, Vercel | passed (ran before the repo went private) |
| typecheck, lint | passed in CI on `ca503f6d`; also run by the builder on `cbfe85f9` (0 lint errors) |
| npm test | 1116/1116 on `ca503f6d` |
| check:perms, audit:prod | pass; no high or critical |
| Full e2e on exact head | 138 passed, 0 failed, 1 skipped, on `ca503f6d` (hub slot) |
| Sam's click-through on the test link | PASS: List from 1024px, switch hidden; Queue link `t=4` opens the right row (aria-current, scrolled into view), bad id falls back to the first track; callout actions 44px; keyboard order and focus rings good; More opens and closes with focus returned; no hover-only controls; no app console errors |
| Live health after merge | `/api/health`, `/`, `/login`, `/signup` all 200; `/dashboard/review` signed out redirects to sign-in (307) |

## What is live and what isn't

- Live: the desktop List on the review queue.
- Known: after "Open full review", the "Back to the List" link can sit partly under the top bar until scrolled.
- Follow-up: the row "More about" button is 36px with a mouse or trackpad (44px on touch); the owner's rule asks for 44px.
- Not checked: light mode, reduced motion, Keep / Not for me / Reply / Download presses, phone landscape at 320 and 430, Safari, Firefox, real phones, screen reader.

mobile-next: `f828b3e1` (Merge main into mobile-next (#772)), preview `dpl_GZ7ZavXNPcLAstAZHkFjsTLBD5wF`, test link repointed.
Rollback target: production deploy `dpl_DeVDE95XhwksmE4HmiecfVb3Nw6f` (merge `f8bd955d`, Vercel Instant Rollback), or a revert PR.
