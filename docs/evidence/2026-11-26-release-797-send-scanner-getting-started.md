# Release 26 Nov 2026: send page refresh fix, scanner idle stop, Getting started routes (#797, #799, #792)

## What went live

| PR | What | Head | Merge | Production deploy |
|---|---|---|---|---|
| #797 | Send page: the done screen refreshes once per send, not in a loop (board #130). Four files: `SubmitForm`, `src/lib/send-done.ts` and two tests (BUILD, lane:standard) | `48da939f` | `8e931b8f` | `dpl_7SbPdiyJzBEUKDd6B6CAiCNUWKyX` |
| #799 | Scanner: a Cloudflare cron `*/15 * * * *` stops the scanner container when it has sat idle, so it stops billing (board #132). Scanner files only; memory stays 3072 MiB (BACKEND, lane:standard) | `b0187e9c` | `3eca24e3` | `dpl_2MJvWp6QbCneWkzYgMcJSdZernm1` |
| #792 | Server routes for the native app's Getting started card: which steps are done, and record once that the desk link was shared. Signed-in only, rate limited, each person sees only their own steps; no token gets 401 (BACKEND, lane:standard, board #122) | `a657c27d` | `6aa310c4` | `dpl_DF1vEFyMZTzwT9p4ELK92pTrn5QD` |

Also on main since the last report: #796, release report for #794 (evidence only): head `cdfecf1c`, merge `96793bc9`, production deploy `dpl_Ho73ACZ1Y7JiVWUAXzoqVr2Btq89`.

Owner words, typed in the Desk: "ship it #796"; "1, yes to all four scanner fixes"; "ship it #797"; "1, all three scanner guards"; "ship it #799"; "goal ok for onboarding"; "ship it #792".

## Checks

| Check | #797 | #799 | #792 |
|---|---|---|---|
| Safety | CLEAR on `48da939f`; ran the 2 new test files, 9/9 | CLEAR on `b0187e9c` | CLEAR on `a657c27d` (6/6) |
| Hub | READY on `48da939f` | READY on `b0187e9c` | READY on `a657c27d` |
| npm test | 1125/1125 (BUILD) | 1119/1119 (load 74; an earlier 1115/1116 run at load 97 was rejected) | 1122/1122 (BACKEND) |
| typecheck, lint, check:perms, audit:prod | 0, 0, ok, clean | in CI `checks` (typecheck, lint, tests) | clean, 0 errors, ok, clean |
| e2e | 138 passed / 1 skipped / 0 failed on `48da939f` | not needed: scanner files only | 138 passed / 1 skipped / 0 failed on `a657c27d` |
| Owner phone check | not needed: bug fix | not needed: no screen | not needed: no screen yet |
| CI `checks` | passed | passed | passed |
| dependency-review, CodeQL Analyze | failed: the private-repo limit (board #98), not findings; named before the owner's word | same | same |
| Live health after merge | `/api/health`, `/`, `/login`, `/signup` all 200 | all 200 | all 200; `GET /api/v1/getting-started` without a token returns 401 |
| Safety merge check | | main `3eca24e3` = `8e931b8f` + `b0187e9c`, tree matches merge-tree; only the cleared commit, none of the held memory commits | main `6aa310c4` = `3eca24e3` + `a657c27d`, tree `4d222580` matches merge-tree |

## Scanner deploy

The Vercel deploy does not change the scanner. The scanner is a Cloudflare Worker that the owner deploys by hand with `npx wrangler deploy` from `scanner/cloudflare`.

- Earlier today the owner deployed Worker version `fb813533` (the 17 Nov sleep fix: a polite stop after 10 idle minutes, a forced stop 10 minutes later). Safety confirmed it live and the scanner reported stopped.
- The `*/15` cron from #799 is on main but is **not live until the owner runs `npx wrangler deploy` again** from a checkout that has `3eca24e3`. `~/floortest` was fast-forwarded to hold it. The new Worker version id goes into the next report.

## What is live and what isn't

- On main: the send page refresh fix, the scanner cron in code, and the Getting started server routes.
- Not live yet: the scanner cron (waits on the owner's deploy). The native Getting started card itself is not built; the routes have no app caller yet.
- Not in the store: the native app is an internal build on the owner's phone only ([goal.md](../goal.md)).

mobile-next: `e1e942cc` (holds `6aa310c4`, `3eca24e3`, `8e931b8f` and the desktop List try-it `965acfa8`), preview `dpl_6mesSMuEQVm8EPFgtGce3rrYrQnV`, test link repointed.
Rollback target: production deploy `dpl_2MJvWp6QbCneWkzYgMcJSdZernm1` (merge `3eca24e3`, Vercel Instant Rollback) for #792 alone, or `dpl_Ho73ACZ1Y7JiVWUAXzoqVr2Btq89` (merge `96793bc9`) for all three; or a revert PR.
