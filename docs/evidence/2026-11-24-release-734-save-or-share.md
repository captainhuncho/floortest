# Release: #734, one "Save or share" button in the phone app (24 Nov 2026)

Inside the phone app, callout cards show one "Save or share" button that opens the iPhone share sheet (Save Image
is in that sheet). The website keeps its separate Save and Share buttons. 4 files, +40 −13, client only, no migrations,
no new packages. A fix for Save image not working in the app (board #91); the owner chose one button on 21 Nov. On the
test link from `4824e121`; the app loads production, so it can only be checked on the phone once live. The owner said
"ship it #734" in the Desk.

| Item | Value |
|---|---|
| PR | #734 |
| Head | `07cbd345` (not updated to main; main's newer commits touch other files) |
| Merge commit | `b74bbc20` |
| Production deploy | `dpl_J4pbN9x8YxML7EAzddHgQ8537uub`, ready |
| Rollback target | `dpl_DmMwFxTdDYcCkquw2yeBaWyVcgaS` (`a7f8eace`, #731), the last live deploy |

## Checks
| Check | Commit | Result |
|---|---|---|
| CI: checks (runs `audit:prod`), Vercel, Vercel Preview Comments | `07cbd345` | green |
| CI: dependency-review, CodeQL (Analyze) | `07cbd345` | failed while the repository was private ("not supported" / "code scanning is not enabled"); the owner made the repository public on 24 Nov; reruns green; GitHub CLEAN, not a draft |
| Typecheck, lint | `07cbd345` | passed, 0 lint errors |
| Unit | `07cbd345` | 1094 passed, 0 failed |
| e2e | `07cbd345` | 134 passed, 1 skipped, 0 failed |
| Safety review | `07cbd345` | cleared |
| Health `/api/health`, `/`, `/login`, `/signup` | production | 200, 200, 200, 200 |

## Other releases since the last code report
- #728, report for #722: merge `d29bef99`.
- #729 Count native listens on the server: merge `88076e8a` (21 Nov). No release report found in `docs/evidence/`.
- #730 Finish native Listened receipts: merge `a5e7d48e` (21 Nov). No release report found.
- #731 Show live Neon status in Ops: merge `a7f8eace` (23 Nov). No release report found.

## After the merge
`main` merged into `mobile-next` as `04152d31`; the test link is repointed to its preview.

## Live versus unfinished
Live: as before, plus the one-button share sheet in the app. Unfinished: the owner's phone check of Save in the app;
the small fixes (#733: passkeys in the app, no Google in the app's settings) wait on lint, unit and e2e on `f4a0d58e`;
passkeys in the app also need Associated Domains on the App ID (owner) and the AASA live; the lock-screen time "--:--"
(board #88).
