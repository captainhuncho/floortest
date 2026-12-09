# Release 4 Dec 2026: native Floor catch-up list (#873) and logo on every tab (#885), with the docs releases #884 and #886

## Build

Two native merges to production, each on the owner's own "ship it" in the Desk: #873, then #885 (its own section below). This report is written afterwards from a branch off main `cee1d658`, with main `b32dcd82` merged in.

Evidence-only releases since the last code report (#877), listed here under the 28 Oct rule:
- #880: release report for #877 and #879, merge `7a4eff39`.
- #881: catch-up release report for #804 and #829 to #871, merge `fc29d14c`.

#884 and #886 changed docs outside `docs/evidence/`, so each has its own section below.

#879 (project handoff docs) has its own report. #882 and #883 (merged outside the Desk, kept on the owner's word) are in the #884 report.

## What shipped

| PR | What | Head | Merge | Production deploy |
|---|---|---|---|---|
| #873 | Native Floor becomes the catch-up list (owner's pick B, board #277): a date eyebrow and a one-line summary, then one card of whole-row items in the owner's order (new tracks to review and tracks waiting over a week go to Queue, a Callout closing soon opens that collection, kept tracks go to Prepare). It replaces the Waiting and Crate tiles. Rules in `FloorBrief` (`FloorHome.swift`); it reads `/queue` and `/collections` next to `/floor`, `/me` and `/prepare`, and a failed read only drops its line (BUILD) | `d45b79be` | `cee1d658` | `dpl_J7ywpbp7UoGC5mahxctMN4jFta3i` |

Native only: the website is unchanged. The app reaches nobody through a store; it runs as an internal build on the owner's devices.

## Checks

| Check | Result |
|---|---|
| Safety | passed: CLEAR on `d45b79be`, confirmed directly with the Desk |
| Hub | passed: READY on `d45b79be` |
| CI `checks` | passed on `d45b79be` |
| Swift tests | passed: 218 passed, 0 failed on `d45b79be` (BUILD), including `FloorBriefTests` and `FloorHomeTests` |
| e2e | not needed: native only |
| Renders | passed: Sam's light and dark renders |
| Owner try | passed: on the iPhone 17 simulator and the owner's iPhone 13, at `c4f75891`. From `c4f75891` to `d45b79be` there is no app-code change (main merged in, docs only; checked by the Desk and the hub) |
| Live health | passed: `/`, `/api/health`, `/login` and `/signup` returned 200 on `dpl_J7ywpbp7UoGC5mahxctMN4jFta3i` (Safety) |
| Safety merge check | passed: merge `cee1d658` has parents `5165d67f` and `d45b79be`; its tree equals the cleared head's tree. mobile-next merge `c420a6b7` has parents `4d89af0b` and `cee1d658` |

## Status

- On main: the native Floor catch-up list. It reaches the owner's devices with the next internal build.
- mobile-next: `c420a6b7` (holds `cee1d658`), then `e465bc82` (holds `b32dcd82`, after #885).
- Next: the Queue card message (#872). It needs main `b32dcd82` merged in and a Safety re-clear.

## #885: logo top left on every tab

Shipped on the owner's "ship it 885" in the Desk, after the exact head was installed on the iPhone 17 simulator for his try.

| PR | What | Head | Merge | Production deploy |
|---|---|---|---|---|
| #885 | The FloorTest logo (crest, name, neutral BETA tag) top left on all five tabs; a tap opens the Floor. Page names are removed from the bar on Floor, Collections, Queue, Prepare and Send (owner, 4 Dec); the tab bar shows where you are. Views and the Xcode project file only, board #305 (BUILD, lane:fast) | `44722bdf` | `b32dcd82` | `dpl_3B6SmnPVxf2zLY48Bq4zEtupk12T` |

| Check | Result |
|---|---|
| Safety | passed: CLEAR on `44722bdf`, confirmed directly with the Desk. `FloorView.swift` has no `WaitingTile` or `CrateTile`, so the old Floor did not come back with the main merge |
| Hub | passed: READY on `44722bdf` |
| CI `checks` | passed on `44722bdf` |
| Swift tests | passed: 218 passed, 0 failed (BUILD) |
| e2e | not needed: native only |
| Renders | passed: Sam's renders, light on all five tabs, dark on the Floor, accessibility XL text with no overlap |
| Owner try | the exact head was installed on the iPhone 17 simulator; the owner then sent "ship it 885" on its own in the Desk. No separate "looks good" is on record |
| Live health | passed: `/`, `/api/health`, `/login` and `/signup` returned 200 on `dpl_3B6SmnPVxf2zLY48Bq4zEtupk12T` (Safety) |
| Safety merge check | passed: merge `b32dcd82` has parents `cee1d658` and `44722bdf`; its tree equals the cleared head's tree. mobile-next merge `e465bc82` has parents `c420a6b7` and `b32dcd82` |

Rollback: native code only, so the website needs no rollback. To take it out of main: a revert PR, or Vercel Instant Rollback to `dpl_J7ywpbp7UoGC5mahxctMN4jFta3i` (main `cee1d658`).

## #884: release report for #882 and #883, with the plan and handoff updates

Shipped on the owner's "ship it 884" in the Desk.

| PR | What | Head | Merge | Production deploy |
|---|---|---|---|---|
| #884 | The #882 and #883 release report (`docs/evidence/2026-12-04-release-882-seo-foundation.md`), N1 marked done in `docs/06-plan.md`, handoff risk 1 cleared and "What is live" updated in `docs/PROJECT_HANDOFF.md` | `d1434fcf` | `eff006aa` | `dpl_DWHtNSpfsN8ikvyNLrXxDQyPs6Hj` |

| Check | Result |
|---|---|
| Safety | passed: CLEAR on `d1434fcf` (main `fc29d14c` merged in, tree `a2df126d`), confirmed directly with the Desk |
| Hub | passed: READY on `d1434fcf` |
| CI `checks` | not run by design: docs only, path-ignored |
| e2e, owner try | not needed: docs only |
| Live health | passed: `/`, `/api/health`, `/login` and `/signup` returned 200 (Safety) |
| Safety merge check | passed: merge `eff006aa` has parents `fc29d14c` and `d1434fcf`, tree `a2df126d`. mobile-next merge `c7ecf1a6` has parents `6477e027` and `eff006aa` |

Rollback: revert PR, or Vercel Instant Rollback to `dpl_9eQs99VjjxtmM7HyLCUHgCociexN` (main `fc29d14c`).

## #886: Codex works through pull requests

Shipped on the owner's "ship it 886" in the Desk. It records his decision of 4 Dec ("1, Codex works through PRs").

| PR | What | Head | Merge | Production deploy |
|---|---|---|---|---|
| #886 | Rule 19 in `docs/working.md`: Codex works only on its own branches off main and opens a PR with a lane label for each change; no pushes to mobile-next, no merging main into mobile-next, no merging PRs into main. The same rule for Codex in `AGENTS.md`, and the handoff baton in `docs/PROJECT_HANDOFF.md` (hub) | `96821d78` | `5165d67f` | `dpl_3BNRXkezXX13BDGqAzUzC96SedDU` |

| Check | Result |
|---|---|
| Safety | passed: CLEAR on `96821d78`, confirmed directly with the Desk. The fix commit on `2a96025d` makes the `AGENTS.md` rule Codex only |
| Hub | passed: READY on `96821d78` |
| CI `checks` | not run by design: docs only (`AGENTS.md` is under `**/*.md`) |
| e2e, owner try | not needed: docs only |
| Live health | passed: `/`, `/api/health`, `/login` and `/signup` returned 200 (Safety) |
| Safety merge check | passed: merge `5165d67f` has parents `eff006aa` and `96821d78`, tree equal to `git merge-tree`. mobile-next merge `4d89af0b` has parents `c7ecf1a6` and `5165d67f`, no outside commits |

Rollback: revert PR, or Vercel Instant Rollback to `dpl_DWHtNSpfsN8ikvyNLrXxDQyPs6Hj` (main `eff006aa`). Codex cannot be messaged by the sessions; it picks the rule up from `AGENTS.md`, and the owner was asked to tell it directly.

## Rollback

- Native code only, so the website needs no rollback. To take it out of main: a revert PR, or Vercel Instant Rollback to `dpl_3BNRXkezXX13BDGqAzUzC96SedDU` (main `5165d67f`).
- No migrations.
