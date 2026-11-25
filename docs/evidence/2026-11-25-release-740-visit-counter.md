# Release: #740, visit counter takes 4 queries, not 8-9 (25 Nov 2026)

Sentry flagged `POST /api/visit` as an N+1: each visit ran 8-9 database queries. The three rate limits now go through
`allowAll` (one insert, one count) instead of `allow()` three times, with the same order and outcome, and the
receiving-link owner lookup joins the existing day-caps query. Same behaviour, fewer round trips. 2 files
(`src/app/api/visit/route.ts`, `tests/visit-counter.test.ts`), no migrations, no new packages. Built by Backend. The
owner said "ship it #740" in the Desk.

| Item | Value |
|---|---|
| PR | #740 (`backend/visit-n-plus-one`) |
| Head | `693ca67f` |
| Merge commit | `ed5ff5a5` |
| Production deploy | `dpl_AjsoHV5QYada41DX51FvXSFcHbkA`, ready |
| Rollback target | `dpl_FmBBXaoJVzT6swhAqjxUazagVt2j` (`082c3f3a`, #739), the last live deploy before it |

## Checks
| Check | Commit | Result |
|---|---|---|
| CI: checks (runs `audit:prod`), CodeQL (Analyze), dependency-review, Vercel | `693ca67f` | all green; GitHub CLEAN, not a draft |
| Unit | `693ca67f` | 1101 passed, 0 failed (hub slot) |
| e2e | n/a | not required: no sending, review, download, receipt or auth change |
| Safety review | `693ca67f` | cleared; patch-id matches |
| Health `/api/health`, `/`, `/login`, `/signup` | production | 200, 200, 200, 200 |
| `POST /api/visit` | production | 204 |

## After the merge
`main` merged into `mobile-next` as `bef64ad6`; the test link is repointed to its preview (`dpl_9gt8aGNQGHMr4Nj6WU8ie9LJeCP8`).

## Other releases since the last code report
- #739, report for #738: merge `082c3f3a`, deploy `dpl_FmBBXaoJVzT6swhAqjxUazagVt2j`.

## Live versus unfinished
Live: the leaner visit counter. Unfinished: Backend watches Sentry for the N+1 dropping off.
