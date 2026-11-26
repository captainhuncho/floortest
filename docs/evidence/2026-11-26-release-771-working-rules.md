# Release 26 Nov 2026: working rules 16 to 18 (#771)

## What went live

| PR | What | Head | Merge | Production deploy |
|---|---|---|---|---|
| #771 | `docs/working.md` rules 16 to 18: who picks up work and how overlaps are handled (16), the codebase map kept current by Build in map-only PRs (17), and the matt skills used across all work without replacing the Safety clear, the e2e gate or the owner's word (18). Each rule quotes the owner's own words (Desk, lane:fast, docs only) | `d1c04c6a` | `6f056c9e` | `dpl_BS6GrZ8Y6B9T7zmZS7AzPkWVDjdr` (site unchanged) |

Owner words, typed in the Desk: "ship it #771". The quotes in the rules were typed by the owner in BUILD (rules 16 to 18) and in the hub ("Approve them", for the matt skills, recorded in `~/.claude/skills/SOURCES.md`).

## Checks

| Check | #771 |
|---|---|
| Safety | CLEAR on `d1c04c6a` (after two wording rounds: `d6da2127`, `194cd35a`) |
| dependency-review, Vercel | passed |
| typecheck, lint, tests, e2e | not needed: one Markdown file, no code |
| Live health after merge | `/api/health`, `/`, `/login`, `/signup` all 200 |
| After-merge check | Safety and the hub verified the merge parents, tree and live routes |

## What is live and what isn't

- Live in the repo: rules 16 to 18 in `docs/working.md`. Nothing on the site changed.
- Not done by this PR: the matt-setup PR (`2fd69cec`, lane:owner) still needs a Safety clear and the owner's word in the Desk.

mobile-next: `ae1eafb0` (Merge main into mobile-next (#771); also holds the desktop List try-it merge `965acfa8`), preview `dpl_AM65G9DZ2SZ46hdtgj8pr67pvTqo`, test link repointed.
Rollback target: production deploy `dpl_5WPnqGhdUnFLnT7Grpm6TyR3YLRv` (merge `1364ca54`, Vercel Instant Rollback), or a revert PR.
