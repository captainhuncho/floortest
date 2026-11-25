# Release 25 Nov 2026: home sample tracks without covers (#754) and lawyer question 43 (#755)

## What went live

| PR | What | Head | Merge | Production deploy |
|---|---|---|---|---|
| #754 | Home: sample tracks show no cover pictures (BUILD, lane:standard) | `c19253e4` | `9d37ecde` | `dpl_FHfBFP3poD3QG8wTR3eH48spDBjF` |
| #755 | Lawyer brief Q43: Sub-processors page removed, providers by category only (docs only) | `1816a4a1` | `09477c06` | docs only, no site change |

Owner words, typed in the Desk: "try it #754", then "home page is good", then "ship it #754" after the e2e gate passed; "ship it #755".

## Checks

| Check | #754 | #755 |
|---|---|---|
| Safety | CLEAR on `c19253e4` (code, then e2e gate) | CLEAR on `1816a4a1`; merge verified (parents, tree, main, mobile-next) |
| CI checks, CodeQL, dependency-review | passed | dependency-review passed; Vercel passed |
| typecheck, lint, test, check:perms, audit:prod | passed (BUILD, before push) | n/a (docs only) |
| e2e on exact head | claim-link 1/1, guards 11/11, ops-held-sends 1/1, invite-only 3/3, site-lock 1/1 (13:46, first site-lock run failed on the test's time budget under machine load, not on the lock) | not needed |
| Owner try on the test link | done: "home page is good" | n/a |
| Live health after merge | `/api/health`, `/`, `/login`, `/signup` all 200; the home page HTML has no `home-covers/` image | 200 x4 |

## What is live and what isn't

- Live: the public home page's sample tracks show title, artist, BPM and length with no cover picture.
- Kept: the cover files in `public/brand/home-covers/` stay in the repo until the owner asks for them to be deleted.
- Not live: the Sub-processors page removal (#757) and the cookie-pages question (#758) are still open.

mobile-next: `1a29796c` (Merge main into mobile-next (#754)), preview `dpl_CXEh56Q5FBLEexioovpwLPo15dqT`, test link repointed.
Rollback target: production deploy before `9d37ecde` (Vercel Instant Rollback), or a revert PR.
