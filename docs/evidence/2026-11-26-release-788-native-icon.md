# Release 26 Nov 2026: native iPhone app icon and one file per screen (#788)

## What went live

| PR | What | Head | Merge | Production deploy |
|---|---|---|---|---|
| #788 | The native iPhone app gets its app icon, and its screens move into one file each (`SignInView.swift`, `FloorView.swift`, `PlayerStore.swift`, `KeychainStore.swift`); sign-in, the Floor and playback behave as before. Nine files in `mobile/native-ios/`. No server change and no change to the website build (BUILD, lane:standard) | `4c483590` | `d842bc6d` | `dpl_FN8Kq24QEndyakJc4EQpVHEyvQPL` |
| #793 | Release report for #786 and #791 (evidence only) | `756b5cd3` | `4b60689f` | `dpl_4Uq7sGABhUq9VDEmYQdiWLucF4e4` |

Owner words, typed in the Desk: "try it #788"; "the icon passed"; "ship it #793"; "ship it #788" (typed again after the hub's READY; two earlier "ship it #788" words, before the phone check and before READY, were not acted on).

## Checks

| Check | #788 |
|---|---|
| Safety | CLEAR on `4c483590`, on main |
| Hub | READY on `4c483590` |
| Owner phone check | iPhone 13, signed Debug build at `4c483590` installed over the existing app: "the icon passed" |
| CI `checks` | passed |
| e2e | not needed: no web change |
| dependency-review, CodeQL Analyze | failed: the private-repo limit (board #98), not findings; merged on the owner's word after the Desk named both reds |
| Live health after merge | `/api/health`, `/`, `/login`, `/signup` all 200 |

## What is live and what isn't

- On main: the native app icon and the one-file-per-screen split. Nothing on the website changed.
- Not in the store: internal build on the owner's phone only ([goal.md](../goal.md)).
- Still to ship: the server routes for Getting started (#792).

mobile-next: `8afce7b2` (holds `d842bc6d` and the desktop List try-it `965acfa8`), preview `dpl_Hs8FegTZhs96K4N9fXxAETLX7GUE`, test link repointed.
Rollback target: production deploy `dpl_4Uq7sGABhUq9VDEmYQdiWLucF4e4` (merge `4b60689f`, Vercel Instant Rollback), or a revert PR.
