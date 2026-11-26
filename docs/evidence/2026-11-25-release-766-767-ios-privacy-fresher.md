# Release 25 Nov 2026: iOS privacy file marks product interaction as linked (#766) and admin labels say Fresher (#767)

## What went live

| PR | What | Head | Merge | Production deploy |
|---|---|---|---|---|
| #766 | iOS `PrivacyInfo.xcprivacy`: product interaction marked linked to the account (one plist value false to true, matching per-account feature-use counts in `src/lib/usage.ts`); tracking stays false (BUILD, lane:auto) | `3760ef9c` | `5e901104` | `dpl_CeaPX9BpkzTXevy5qFkscw85Vzmq` (site unchanged; the file ships with the next app build) |
| #767 | Admin labels call the free plan "Fresher": account page plan dropdown and the Revenue legend; plan value stays `free`; `docs/product/receiver.md` updated (BUILD, lane:standard, look-only) | `8ca03533` | `2b1340d8` | `dpl_7fjAv7Hq2YQ1KoN9oZ6KvybuMhQx` |

Owner words, typed in the Desk: "ship it #766"; "try it #767", then "ship it #767". The owner's yes to the "Fresher" name was given in BUILD; the plan was already renamed in Admin and live `/pricing` shows Fresher.

Also listed here (docs outside evidence, no report of its own): #764, App Store listing draft brought in line with the app, merge `dd2d46f6`. The evidence-only #765 (report for #757) needs no line.

## Checks

| Check | #766 | #767 |
|---|---|---|
| Safety | CLEAR on `3760ef9c` | CLEAR on `8ca03533` (look-only); test merge into mobile-next verified |
| CI checks, CodeQL, Analyze, dependency-review, Vercel | passed | passed |
| typecheck, lint, check:perms, audit:prod | passed (BUILD, before push) | passed (BUILD, before push) |
| npm test | 1114/1114 | 1112/1113; `person-notes-replies` crashed under machine load and passed 2/2 alone (flake ruling accepted by Safety) |
| e2e on exact head | not needed: the iOS file is not served by the site | not needed: admin label text only, no test asserts it |
| Owner try on the test link | n/a | done (mobile-next `0413cd58`) |
| Live health after merge | `/api/health`, `/`, `/login`, `/signup` all 200 | 200 x4 |

## What is live and what isn't

- Live: admin screens show "Fresher" for the free plan.
- On main, not yet in a released app: the iOS privacy file change reaches users with the next app build.
- Owner step: App Store Connect privacy labels must match (product interaction linked to the user). Only the owner can change them.
- Follow-up: the "Manifest gap" lines in `docs/app-store-review.md` and `mobile/store-listing.md` are now stale; BUILD sends a small docs PR.

mobile-next: `d38bfe17` (Merge main into mobile-next (#766), contains #767), preview `dpl_B7xqW3ATLqXZF4Sa3jLjC6zqhzzp`, test link repointed.
Rollback target: production deploy `dpl_FJXCSaR4wLm8fmPMo4mB8DsrHyUx` (merge `dd2d46f6`, Vercel Instant Rollback), or a revert PR.
