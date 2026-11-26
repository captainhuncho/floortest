# Release 25 Nov 2026: lawyer brief Q43 records the approval of no provider names (#758)

Catch-up report, written 26 Nov. This PR was first listed as a one-liner in the #756 report, but docs outside `docs/evidence/` get a report of their own (owner, 28 to 29 Oct). The owner chose the catch-up, typed in the hub: "1, write it".

## What went live

| PR | What | Head | Merge | Production deploy |
|---|---|---|---|---|
| #758 | `docs/legal-review.md` Q43 (+3/-1): the brief says the cookie pages describe providers by kind too, and records the owner's report in the Desk, "lawyer has approved the no name use", with (b) the transfer notice, (e) the SCC line and (f) the cookie pages still to confirm; #762 later recorded those (Desk, lane:fast, docs only) | `8539b46d` | `38566523` | `dpl_673HuxpgULg2ywBu66MiYjxNGCjv` (site unchanged) |

Owner words, typed in the Desk: "ship it #758".

## Checks

| Check | #758 |
|---|---|
| Safety | CLEAR on `8539b46d` |
| dependency-review, Vercel | passed |
| typecheck, lint, tests, e2e | not needed: Markdown only, no code |
| Live health after merge | `/api/health`, `/`, `/login`, `/signup` all 200 |

## What is live and what isn't

- Live in the repo: the Q43 record as of 25 Nov afternoon. Nothing on the site changed.
- Superseded in part by #762, which records the lawyer's approval of (b), (e) and (f). The DPA check stays open (board #71).

Rollback target: production deploy `dpl_3KpnEzibXQU2n99kMLRmu4GjPi5w` (merge `5e70ee54`, Vercel Instant Rollback), or a revert PR.
