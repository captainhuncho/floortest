# Release 25 Nov 2026: Sub-processors page removed, providers described by kind (#757)

## What went live

| PR | What | Head | Merge | Production deploy |
|---|---|---|---|---|
| #757 | Remove the Sub-processors page and its footer link; Privacy and Cookies describe service providers by kind, with no names or countries (BUILD, lane:standard, red: legal wording) | `1a1cf59e` | `8769c8ea` | `dpl_EDQWhTu8DWoCKQFa6k4RxGxPrNZV` |

Owner words, typed in the Desk: "1, yes to the wording, and the lawyer approved all three"; "try it #757"; "ship it #757" (sent again once the e2e gate passed).

Also listed here (docs outside evidence, no report of its own): #762, lawyer brief Q43 follow-up recording the owner's answer, merge `54f2d28d`. The evidence-only #763 (report for #761) needs no line.

## Checks

| Check | #757 |
|---|---|
| Safety | CLEAR (code) on `1a1cf59e` (= cleared `dfeda7f3` plus a clean merge of main `4edc8335`, tree verified) |
| Legal wording | Privacy and Cookies page files identical at `dfeda7f3` (tried by the owner) and `1a1cf59e` (hub check) |
| CI checks, CodeQL, Analyze, dependency-review, Vercel | passed on `1a1cf59e` |
| typecheck, lint, check:perms, audit:prod | passed (BUILD, before push) |
| npm test | 1116/1116 on `1a1cf59e` |
| e2e on exact head | guards + csp + sharing 20/20, site-lock 1/1 (booked slot 22:34 to 22:42) |
| Owner try on the test link | done on `dfeda7f3` (mobile-next `d5d50c5d`) |
| Live after merge | `/api/health`, `/`, `/login`, `/signup` all 200; `/subprocessors` 404; no `/subprocessors` link on the home page; `/privacy` and `/cookies` 200 with none of Vercel, Neon, Cloudflare, Resend, Sentry, Turnstile in the page |

## What is live and what isn't

- Live: no Sub-processors page or link; Privacy "Who processes data for us" and Cookies "Other services" name providers by what they do.
- Open on the owner's list: the DPA check for the providers (shared board #71).

mobile-next: `1b9657dd` (Merge main into mobile-next (#757)), preview `dpl_FyZvTKt6kZWXu4nX5hFtcPPp1NW1`, test link repointed.
Rollback target: production deploy `dpl_68WTj8L5MceBGHrNUoKW8yp3ttsR` (merge `272d3b53`, Vercel Instant Rollback), or a revert PR.
