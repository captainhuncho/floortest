# Release: #742, pin Node 24 for builds, CI and local (25 Nov 2026)

`package.json` engines was `>=22.5`, an open range: Vercel took the newest Node it had and would move to the next major
by itself, while CI tested on 22. Engines is now `24.x` and CI uses 24, so Vercel, CI and local match. 5 files
(`package.json`, `package-lock.json`, `.github/workflows/ci.yml`, `README.md`, `docs/9. Setup.md`), no app code, no
migrations, no new packages. Built by Backend. The owner said "ship it #742" in the Desk.

| Item | Value |
|---|---|
| PR | #742 (`backend/node-24-pin`) |
| Head | `2395da52` |
| Merge commit | `5bc21cbc` |
| Production deploy | `dpl_AesC9Dpp8JH2BdHvS5hhMp8RcCNX`, ready |
| Rollback target | `dpl_J5Mu45p85swK7PJjeMJF43kw4Ceo` (`ffbef48a`, #741), the last live deploy before it |

## Checks
| Check | Commit | Result |
|---|---|---|
| CI: checks (runs `audit:prod`), CodeQL (Analyze), dependency-review, Vercel | `2395da52` | all green; GitHub CLEAN, not a draft |
| Unit | `2395da52` | 1100 passed, 0 failed on Node 24.22.2 (hub slot) |
| e2e | n/a | not required: engines and CI only |
| Safety review | `2395da52` | cleared; diff md5 matches |
| Vercel build log | `5bc21cbc` | "Skipping build cache since Node.js version changed from 26.x to 24.x": production had been building on Node 26 |
| Health `/api/health`, `/`, `/login`, `/signup` | production | 200, 200, 200, 200 |

## After the merge
`main` (with #744) merged into `mobile-next` as `aa39d169`; the test link is repointed to its preview
(`dpl_3ZeqfFGBQa43YqxbSc73hZhEH7zu`).

## Other releases since the last code report
- #744, report for #741: merge `54431963`, deploy `dpl_BQtZz9dL3oYyd6QgpVAXDK2zsxTf` (merged right after #742).

## Live versus unfinished
Live: builds pinned to Node 24 (were on 26 before this release). Nothing users see changes.
