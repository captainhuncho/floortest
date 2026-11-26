# Release 25 Nov 2026: lawyer brief Q43 records the lawyer's approval (#762)

Catch-up report, written 26 Nov. This PR was first listed as a one-liner in the #757 report, but docs outside `docs/evidence/` get a report of their own (owner, 28 to 29 Oct). The owner chose the catch-up, typed in the hub: "1, write the two catch-up reports".

## What went live

| PR | What | Head | Merge | Production deploy |
|---|---|---|---|---|
| #762 | `docs/legal-review.md` Q43 (one line): records the owner's words, typed in the Desk, "yes to the wording, and the lawyer approved all three", covering the transfer notice, the SCC line and the cookie pages; the DPA check stays open (Desk, lane:fast, docs only) | `bd923fe9` | `54f2d28d` | `dpl_HWX2CMDLtpKkd8rMFBSwYwNwnAqh` (site unchanged) |

Owner words, typed in the Desk: "ship it #762".

## Checks

| Check | #762 |
|---|---|
| Safety | CLEAR on `bd923fe9` |
| dependency-review, Vercel | passed |
| typecheck, lint, tests, e2e | not needed: one Markdown line, no code |
| Live health after merge | `/api/health`, `/`, `/login`, `/signup` all 200 |

## What is live and what isn't

- Live in the repo: the Q43 record. Nothing on the site changed.
- Still open: the DPA check (board #71).

Rollback target: production deploy `dpl_rxnQH5fC3HWt6C1FUwDca1viuwoX` (merge `4edc8335`, Vercel Instant Rollback), or a revert PR.
