# Release 25 Nov 2026: five unused home cover pictures deleted (#761)

## What went live

| PR | What | Head | Merge | Production deploy |
|---|---|---|---|---|
| #761 | Delete the five unused home cover pictures in `public/brand/home-covers/` (harbour-lights, harmattan, kenkey-groove, night-bus-vip, second-light) and one line in `docs/04-design.md` (BUILD, lane:owner, deletion) | `86106ebc` | `4edc8335` | `dpl_rxnQH5fC3HWt6C1FUwDca1viuwoX` |

Owner words: yes to delete the listed files, given in BUILD after seeing the list; "ship it #761" typed in the Desk.

Also listed here (evidence-only, no report of its own): #760, release report for the site-lock cache fix, merge `0a6a4249`.

## Checks

| Check | #761 |
|---|---|
| Safety | CLEAR on `86106ebc`; merge verified (parents `0a6a4249` + `86106ebc`, tree, main, mobile-next) |
| CI checks, CodeQL, Analyze, dependency-review, Vercel | passed on `86106ebc` |
| typecheck, lint, test, check:perms, audit:prod | passed (BUILD, before push); npm test 1114/1114 in a booked slot |
| e2e on exact head | not run: static file removal, no sign-in, upload, download or payment path touched; Safety did not ask for it |
| References | on main, `home-covers` appeared only in docs; no code used the files |
| Live after merge | `/api/health`, `/`, `/login`, `/signup` all 200; all five `/brand/home-covers/*.webp` URLs return 404 |

## What is live and what isn't

- Live: the five cover pictures are no longer served. The home page has shown no cover pictures since #754.
- Recoverable: the files are in git history at `4adf304a`.
- Not live: the Sub-processors page removal (#757) waits on BUILD marking it ready, then the owner's try.

mobile-next: `3b4c9f42` (Merge main into mobile-next (#761)), preview `dpl_BRTaMo9eqgdnZXgVyjT3xoCLrxfD`, test link repointed.
Rollback target: production deploy `dpl_4E5pbp8JN2ZnS8LLWSdN1WuaW2uX` (merge `0a6a4249`, Vercel Instant Rollback), or a revert PR.
