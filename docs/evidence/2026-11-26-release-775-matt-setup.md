# Release 26 Nov 2026: matt skills setup (#775)

## What went live

| PR | What | Head | Merge | Production deploy |
|---|---|---|---|---|
| #775 | Setup for the matt skills: a short section in `CLAUDE.md`, plus `docs/agents/domain.md`, `docs/agents/issue-tracker.md` and `docs/agents/triage-labels.md` (where specs live, how tickets and labels work, and the limits: the skills never replace the Safety clear, the e2e gate or the owner's word). Docs only, lane:owner | `ab262611` | `48a5d4d4` | `dpl_Dxz5xmNhso6rvjxyCWvpAbBzXPVE` (site unchanged) |
| #774 | Catch-up release reports for #758, #762 and #764 (evidence only, no report of its own) | `06858a4f` | `95bcf861` | `dpl_32Tx3iXTEY3Xg54whtQz81zkfqu3` |

Owner words, typed in the Desk: "ship it #774", then "ship it #775".

## Checks

| Check | #775 |
|---|---|
| Safety | CLEAR on `ab262611` |
| Vercel | passed |
| dependency-review | failed: the private-repo limit (board #98), not a finding; merged on the owner's word after the Desk named the red |
| typecheck, lint, tests, e2e | not needed: Markdown only, no code |
| Live health after merge | `/api/health`, `/`, `/login`, `/signup` all 200 |

## What is live and what isn't

- Live in the repo: the matt setup section in `CLAUDE.md` and the three `docs/agents/` files. Nothing on the site changed.
- Known nit, not fixed here: `docs/agents/issue-tracker.md` says the repo is public; it is private. A one-line follow-up.
- Still open: the private-repo reds (board #98) wait on the owner's pick.

mobile-next: `ff2dcb7b` (holds `48a5d4d4` and the desktop List try-it merge `965acfa8`), preview `dpl_232vUBJuK3WiudiYnZfFERvBUxWy`, test link repointed.
Rollback target: production deploy `dpl_32Tx3iXTEY3Xg54whtQz81zkfqu3` (merge `95bcf861`, Vercel Instant Rollback), or a revert PR.
