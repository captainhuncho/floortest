# Release 25 Nov 2026: site-lock cache shared across module copies (#756)

## What went live

| PR | What | Head | Merge | Production deploy |
|---|---|---|---|---|
| #756 | Site lock: one shared lock cache for every copy of the gate module, so turning the lock on or off takes effect everywhere (BACKEND, server-only) | `4c2725b6` | `2a47c022` | `dpl_DkzAJrNoxVy7wWpcJUqn9JXP7hhB` |

Owner words, typed in the Desk: "ship it #756".

Also listed here (docs-only release with no report of its own): #758, lawyer brief Q43(f), cookie pages describe providers by kind too, merge `38566523`, docs only, no site change.

## Checks

| Check | #756 |
|---|---|
| Safety | CLEAR on `4c2725b6` |
| CI checks, CodeQL, dependency-review, Vercel | passed on `4c2725b6` |
| typecheck, lint, test, check:perms, audit:prod | passed (BACKEND, before push) |
| e2e on exact head | site-lock 1/1, invite-only 3/3 |
| Owner try on the test link | not needed (server-only, no visible change) |
| Live health after merge | `/api/health`, `/`, `/login`, `/signup` all 200 |

## What is live and what isn't

- Live: the site-lock setting is read from one shared cache, so every server route sees the same lock state.
- Not live: the Sub-processors page removal (#757) waits on the owner's yes to the wording and the lawyer points.

mobile-next: `f93e2b71` (Merge main into mobile-next (#756)), preview `dpl_4rexCWriKRjbjaZxrCWdLbzsL8Lk`, test link repointed.
Rollback target: production deploy before `2a47c022` (Vercel Instant Rollback), or a revert PR.
