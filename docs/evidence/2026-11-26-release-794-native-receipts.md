# Release 26 Nov 2026: native iPhone app Sent list and receipts (#794)

## What went live

| PR | What | Head | Merge | Production deploy |
|---|---|---|---|---|
| #794 | The native iPhone app gets a Sent list (from the Floor's top left, newest first) and a private receipt per track (Delivered to Played out, with times and a "What these mean" panel). Read-only on the existing `GET /api/v1/sends`. Six files in `mobile/native-ios/` (`SentView.swift`, `ReceiptView.swift`, `APIClient.swift`, `FloorView.swift`, the Xcode project and `ReceiptsTests.swift`). No server change and no change to the website build (BUILD, lane:standard) | `9ead05c0` | `ae6eba06` | `dpl_2eZ8ePfaQKkxiqB8BNou85JPaDqe` |
| #795 | Release report for #788 (evidence only) | `c75cc2ab` | `5e46834c` | `dpl_DgfWBnqiDyZnaT6TsakXFF4SJxP5` |

Owner words, typed in the Desk: "try it #794, Sent and receipts on my phone"; "Sent and receipts passed"; "ship it #794"; "ship it #795".

## Checks

| Check | #794 |
|---|---|
| Safety | CLEAR on `9ead05c0`, on main after the retarget |
| Hub | READY on `9ead05c0` |
| swift test | 24/24 |
| Owner phone check | the owner, iPhone 13, signed device build at `9ead05c0`, signed in: Sent list and a receipt checked, "Sent and receipts passed" |
| CI `checks` | passed (a base change does not start ci.yml; started by a close and reopen) |
| e2e | not needed: no web change |
| dependency-review, CodeQL Analyze | failed: the private-repo limit (board #98), not findings; merged on the owner's word after the Desk named both reds |
| Live health after merge | `/api/health`, `/`, `/login`, `/signup` all 200 (also after #795) |

Note on #788's report: it has no swift test row; Safety ran the move-only commit's tests and BUILD ran 19/19.

## What is live and what isn't

- On main: the native Sent list and receipts. Nothing on the website changed.
- Not in the store: internal build on the owner's phone only ([goal.md](../goal.md)).
- Still to ship: the server routes for Getting started (#792).

mobile-next: `662c33b3` (holds `ae6eba06`, `5e46834c` and the desktop List try-it `965acfa8`), preview `dpl_FzWriHxn1vdyDs8a9sfZGae1onfK`, test link repointed.
Rollback target: production deploy `dpl_FN8Kq24QEndyakJc4EQpVHEyvQPL` (merge `d842bc6d`, Vercel Instant Rollback), or a revert PR.
