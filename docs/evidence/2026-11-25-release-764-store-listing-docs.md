# Release 25 Nov 2026: App Store listing draft brought in line with the app (#764)

Catch-up report, written 26 Nov. This PR was first listed as a one-liner in the #766/#767 report, but docs outside `docs/evidence/` get a report of their own (owner, 28 to 29 Oct). The owner chose the catch-up, typed in the hub: "1, write the two catch-up reports".

## What went live

| PR | What | Head | Merge | Production deploy |
|---|---|---|---|---|
| #764 | `docs/app-store-review.md` (+6/-5) and `mobile/store-listing.md` (+5/-4): the App Store listing draft matches what the app does (BUILD, lane:auto, docs only) | `3cbea999` | `dd2d46f6` | `dpl_FJXCSaR4wLm8fmPMo4mB8DsrHyUx` (site unchanged) |

Owner words, typed in the Desk: "ship it #764".

## Checks

| Check | #764 |
|---|---|
| Safety | CLEAR on `3cbea999` |
| dependency-review, Vercel | passed |
| typecheck, lint, tests, e2e | not needed: two Markdown files, no code |
| Live health after merge | `/api/health`, `/`, `/login`, `/signup` all 200 |

## What is live and what isn't

- Live in the repo: the updated listing draft. Nothing on the site or in the app changed.
- Owner step: App Store Connect listing and privacy labels are set by the owner.

Rollback target: production deploy `dpl_HEUSSEc3TvdzsH94CT7DqzsAtvQ6` (merge `6befc86e`, Vercel Instant Rollback), or a revert PR.
