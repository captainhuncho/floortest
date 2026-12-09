# Release 3–4 Dec 2026: glob pin under the Sentry bundler plugin, and the project handoff docs (#877, #879)

## Build

Two releases went to production, one merge each, both on the owner's word in the Desk. Each is listed with the head Safety cleared. This report is written afterwards from a branch off main `6095983f`.

Gap: #804 and #829 to #871 were merged with no report on main. They are covered by the catch-up report (#881), not here.

## What shipped

| PR | What | Head | Merge | Production deploy |
|---|---|---|---|---|
| #877 | Security: moves the `glob` pin under Sentry's bundler plugin to 14.0.6, so the `minimatch` it pulls in is a patched version (BUILD) | `fc3a244b` | `40b18cb9` | `dpl_5hhgg5YvJjYJ1DWzXHenRhDMxGpt` |
| #879 | Docs: reconciles `docs/PROJECT_HANDOFF.md` with the current native state, adds the Floor workflow proposal and three Queue concept images, updates `docs/06-plan.md`, `docs/product/receiver.md` and the agent guides, and adds a CLAUDE.md pointer row plus a duty for every session to update `PROJECT_HANDOFF.md` before handing off (hub, with Codex corrections) | `cae4ee17` | `6095983f` | `dpl_H1U7bYMZGFqEsqpaYnAB3q1dH9Yi` |

Owner words, typed in the Desk: "ship it 877"; "ship it 879".

Held, not merged: the first READY for #879 at `9e34c865`. The hub withdrew it after new commits (`3ba769fd`, `cae4ee17`), Safety voided its clear, and #879 shipped only after a fresh READY and Safety's own clear at `cae4ee17`, confirmed directly with the Desk.

## Checks

| Check | Result |
|---|---|
| Safety | passed: CLEAR on each exact head before its merge, confirmed directly with the Desk |
| Hub | passed: READY on each exact head before its merge |
| CI `checks` | passed on #877. On #879 not run by design: `ci.yml` path-ignores `docs/**` and `**/*.md`, and every changed file is under those paths. Vercel checks passed |
| e2e | #877: passed, 140 passed, 1 skipped, 0 failed on `fc3a244b` (BUILD, local server, test accounts; per the hub's READY). #879: not required (docs and images only) |
| Owner try | not needed: no screen change in either |
| Secrets and metadata | passed on #879: no secrets or private data; the WebP images carry no metadata (Safety) |
| CLAUDE.md change | flagged by Safety (adds a pointer row and a handoff duty; loosens no security rule); shown to the owner in the Desk before "ship it 879" (Desk) |
| Live health | passed after #879: `/`, `/api/health`, `/login` and `/signup` returned 200 on deploy `dpl_H1U7bYMZGFqEsqpaYnAB3q1dH9Yi` (Safety, GET only) |
| Safety merge check | passed: merge `6095983f` has parents `40b18cb9` and `cae4ee17`, tree `4ac57a35` equals `git merge-tree --write-tree`. mobile-next merge `f2e266af` has parents `600123c0` and `6095983f`, tree `1f4e8e84` equals `git merge-tree --write-tree` |

## Status

- Live on floortest.app: the patched dependency (#877) and the handoff docs (#879). No change on any screen.
- mobile-next: `f2e266af` (holds `6095983f`), preview `dpl_AJMfpSHmgkDgsgwyyqQXfK6qGyvu`, branch alias pointing at it. Safety verified it. After #877, mobile-next was `600123c0`.
- Open PRs that now need main `6095983f` merged in and a fresh Safety clear: Queue card message (#872) and Floor catch-up list (#873).

## Rollback

- Vercel Instant Rollback: `dpl_5hhgg5YvJjYJ1DWzXHenRhDMxGpt` (merge `40b18cb9`) undoes #879 only. Rolling back past #877 brings back the unpatched dependency; prefer a revert PR for that.
- Or a revert PR.
- No migrations in either release.

## Next

Floor catch-up list (#873) to the owner's try, then the Queue card message (#872), then App Settings with a profile card.
