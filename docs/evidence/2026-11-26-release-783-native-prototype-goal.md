# Release 26 Nov 2026: goal set to a native iPhone prototype first (#783)

## What went live

| PR | What | Head | Merge | Production deploy |
|---|---|---|---|---|
| #783 | `docs/goal.md` only. The iPhone part of the goal is now a working native SwiftUI app (`mobile/native-ios/`) on the owner's phone as an internal test build, covering sign-in, The Floor, playback with the lock screen, Keep and Not for me, receipts and the Terms screen. App Store submission and listing, in-app purchases, push and the App Store review items are out of scope until the owner says the prototype works; work already started on them is paused as-is. The Capacitor wrapper (`mobile/`) stays as the backup. Native sign-in and sessions stay the owner's call with a Safety review, never `lane:auto` (lane:fast) | `11704ed8` | `ebd70efe` | `dpl_HY8qCaLefv3mikVqiW46kgaga4Gz` |
| #782 | Release report for #778 (evidence only) | `052a91fc` | `989071dd` | `dpl_FpnXBvXFWn4FFWhFsJfmXGsZZdpf` |

Owner words, typed in the Desk: "goal ok" (first wording, native app on the App Store), then, after the owner chose a prototype first, "goal ok" for the wording at `11704ed8`; "ship it #782"; "ship it #783".

## Checks

| Check | #783 |
|---|---|
| Safety | CLEAR on `11704ed8` (re-cleared after the rewording; condition: the owner's "goal ok" for this wording typed in the Desk, met before merge) |
| Hub | READY on `11704ed8` |
| typecheck, lint, tests, e2e | not needed: one docs file, no code |
| CI `checks` | did not run (docs only) |
| dependency-review | failed: the private-repo limit (board #98), not a finding; merged on the owner's word after the Desk named it |
| Live health after merge | `/api/health`, `/`, `/login`, `/signup` all 200 |

## What is live and what isn't

- Live: the new goal text. Nothing on the site changed.
- Not live: the native app itself (draft PRs #784, #785, #786, not merged).

mobile-next: `8c4244ad` (holds `ebd70efe` and the desktop List try-it `965acfa8`), preview `dpl_jXoY7LxMcX3pXJyVgqU5aKtKMQ4K`, test link repointed.
Rollback target: production deploy `dpl_FpnXBvXFWn4FFWhFsJfmXGsZZdpf` (merge `989071dd`, Vercel Instant Rollback), or a revert PR.
