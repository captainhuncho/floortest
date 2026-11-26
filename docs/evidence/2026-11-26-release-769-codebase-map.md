# Release 26 Nov 2026: codebase map refreshed from main (#769)

## What went live

| PR | What | Head | Merge | Production deploy |
|---|---|---|---|---|
| #769 | `graphify-out/` (4 files: `graph.json`, `graph.html`, `GRAPH_REPORT.md`, `manifest.json`) rebuilt from `main` `1364ca54` with `graphify update .` (code re-extracted, no LLM): 10,278 nodes and 29,822 edges, up from 3,213 nodes built 20 Oct. Map-only PR, per working rule 17 (BUILD, lane:fast) | `414b57c2` | `da3e027e` | `dpl_FKfYiYvfV2QpDb3vjbMXxDqeMcQ3` (site unchanged) |

Owner words, typed in the Desk: "ship it #769". The refresh itself follows the owner's words typed in BUILD on 26 Nov: "always keep /graphify upto date".

## Checks

| Check | #769 |
|---|---|
| Safety | CLEAR on `414b57c2`, including the secret scan of the map files |
| dependency-review, Vercel | passed |
| typecheck, lint, tests, e2e | not needed: generated map files only, no app code |
| Live health after merge | `/api/health`, `/`, `/login`, `/signup` all 200 |

## What is live and what isn't

- Live in the repo: the refreshed map. Nothing on the site changed; `graphify-out/` is not served.
- The map is built from `1364ca54`, so it does not include #771, #773 or this release. BUILD refreshes it again after the next release, as rule 17 says.

mobile-next: `54f6a013` (Merge main into mobile-next (#769); still holds the desktop List try-it merge `965acfa8`), preview `dpl_DrxnTJey3je1Krnxeyi6QGVy9BwG`, test link repointed.
Rollback target: production deploy `dpl_5KYXP7foZ3mew1d3bDmRzfaEnaMv` (merge `42bdfe4a`, Vercel Instant Rollback), or a revert PR.

Also listed (evidence only, no report of its own): #773, release report for #771, merge `42bdfe4a`.
