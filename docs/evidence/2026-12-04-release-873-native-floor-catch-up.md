# Release 4 Dec 2026: native Floor catch-up list (#873)

## Build

One merge to production, on the owner's "ship it 873" in the Desk. This report is written afterwards from a branch off main `cee1d658`.

Docs-only releases since the last code report (#877), listed here under the 28 Oct rule:
- #880: release report for #877 and #879, merge `7a4eff39`.
- #881: catch-up release report for #804 and #829 to #871, merge `fc29d14c`.
- #884: release report for #882 and #883, plus N1 and handoff risk 1 cleared, merge `eff006aa`.
- #886: "Codex works through pull requests" (rule 19 in `docs/working.md`, `AGENTS.md`, handoff), merge `5165d67f`.

#879 (project handoff docs) has its own report. #882 and #883 (merged outside the Desk, kept on the owner's word) are in the #884 report.

## What shipped

| PR | What | Head | Merge | Production deploy |
|---|---|---|---|---|
| #873 | Native Floor becomes the catch-up list (owner's pick B, board #277): a date eyebrow and a one-line summary, then one card of whole-row items in the owner's order (new tracks to hear and tracks waiting over a week go to Queue, a Callout closing soon opens that collection, kept tracks go to Prepare). It replaces the Waiting and Crate tiles. Rules in `FloorBrief` (`FloorHome.swift`); it reads `/queue` and `/collections` next to `/floor`, `/me` and `/prepare`, and a failed read only drops its line (BUILD) | `d45b79be` | `cee1d658` | `dpl_J7ywpbp7UoGC5mahxctMN4jFta3i` |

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
- mobile-next: `c420a6b7` (holds `cee1d658`).
- Next: the logo on every tab (#885), then the Queue card message (#872). Both need main `cee1d658` merged in and a Safety re-clear.

## Rollback

- Native code only, so the website needs no rollback. To take it out of main: a revert PR, or Vercel Instant Rollback to `dpl_3BNRXkezXX13BDGqAzUzC96SedDU` (main `5165d67f`).
- No migrations.
