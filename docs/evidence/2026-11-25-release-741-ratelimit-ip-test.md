# Release: #741, test locks the Vercel-only client IP guard (25 Nov 2026)

On Vercel, rate limits must key on `x-vercel-forwarded-for` only, because a client can set `cf-connecting-ip`,
`x-real-ip` and `x-forwarded-for` itself. Nothing tested that branch of `ipFrom`, so removing the `process.env.VERCEL`
check would have gone unnoticed. Test only: 1 file (`tests/ratelimit-ip.test.ts`), no app code, no migrations, no new
packages. Built by Backend. The owner said "ship it #741" in the Desk.

| Item | Value |
|---|---|
| PR | #741 (`backend/ratelimit-real-ip`) |
| Head | `304437e7` |
| Merge commit | `ffbef48a` |
| Production deploy | `dpl_J5Mu45p85swK7PJjeMJF43kw4Ceo`, ready |
| Rollback target | `dpl_GqygSsK9HwwTVuLi1kRZaJHiFfM4` (`c400f93c`, #743), the last live deploy before it |

## Checks
| Check | Commit | Result |
|---|---|---|
| CI: checks (runs `audit:prod`), CodeQL (Analyze), dependency-review, Vercel | `304437e7` | all green; GitHub CLEAN, not a draft |
| Unit | `304437e7` | 1102 passed, 0 failed (hub slot) |
| e2e | n/a | not required: test-only change |
| Safety review | `304437e7` | cleared; diff md5 matches |
| Health `/api/health`, `/`, `/login`, `/signup` | production | 200, 200, 200, 200 |

## After the merge
`main` merged into `mobile-next` as `fab798ac`; the test link is repointed to its preview (`dpl_978TEJLBTTMovuFGCqTJPyJyxyfv`).

## Other releases since the last code report
- #743, report for #740: merge `c400f93c`, deploy `dpl_GqygSsK9HwwTVuLi1kRZaJHiFfM4`.

## Live versus unfinished
Live: nothing users see; the IP guard is now covered by a test. Unfinished: #742 (Node 24 pin) waits on the owner.
