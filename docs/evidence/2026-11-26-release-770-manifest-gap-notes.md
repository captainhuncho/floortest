# Release 26 Nov 2026: stale manifest-gap notes removed (#770)

## What went live

| PR | What | Head | Merge | Production deploy |
|---|---|---|---|---|
| #770 | Drops the stale "Manifest gap" lines left after #766: `docs/app-store-review.md` (+6/-6), `mobile/store-listing.md` (+1/-1), and the comment block at the top of `mobile/ios/App/App/PrivacyInfo.xcprivacy` (+3/-3, comment text only: product interaction now described as linked, per-account feature-use counts in `src/lib/usage.ts`; no plist value changed) (BUILD, lane:fast) | `8ce04fbf` | `f8bd955d` | `dpl_DeVDE95XhwksmE4HmiecfVb3Nw6f` (site unchanged) |

Owner words, typed in the Desk: "ship it #770".

## Checks

| Check | #770 |
|---|---|
| Safety | CLEAR on `8ce04fbf` |
| checks, CodeQL, Analyze, dependency-review, Vercel | passed (ran before the repo went private) |
| typecheck, lint, tests, e2e | not needed: Markdown and a plist comment, no code or plist values |
| Live health after merge | `/api/health`, `/`, `/login`, `/signup` all 200 |

## What is live and what isn't

- Live in the repo: the listing docs and the privacy file comment match the #766 change. Nothing on the site changed.
- The privacy file reaches users with the next app build; its values were already changed by #766.
- Owner step, unchanged: App Store Connect privacy labels must say product interaction is linked.

mobile-next: `260d83e6` (Merge main into mobile-next (#770); still holds the desktop List try-it merge `965acfa8`), preview `dpl_DtDrGdHTedepw1XkMazZxtCVvR8P`, test link repointed.
Rollback target: production deploy `dpl_FKfYiYvfV2QpDb3vjbMXxDqeMcQ3` (merge `da3e027e`, Vercel Instant Rollback), or a revert PR.
