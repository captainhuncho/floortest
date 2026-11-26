# Release 26 Nov 2026: native SwiftUI iPhone app, sign-in (#784)

## What went live

| PR | What | Head | Merge | Production deploy |
|---|---|---|---|---|
| #784 | The native SwiftUI iPhone app (`mobile/native-ios/`, bundle `app.floortest.native`), rescued from the 21 Nov handoff, plus its handoff doc. Sign-in, keeping the session across close and reopen, and sign-out. No server change and no change to the website build (BUILD, red lane: native sign-in, board #117) | `0a4a52aa` | `f3864de7` | `dpl_72pbq9533wdqNN6VHYXHS3kVbzFR` |
| #787 | Release report for #783 (evidence only) | `20d4229d` | `e946dbd5` | `dpl_8VuV7HGeXsAsR8usr4mFdzLcHSSt` |

Owner words, typed in the Desk: "try it #784"; "yes to both checks, a" (the phone check passed and the native PRs ship in order); "ship it #787"; "ship it #784".

## Checks

| Check | #784 |
|---|---|
| Safety | CLEAR on `0a4a52aa`; P3s for before TestFlight on board #119 |
| Hub | READY on `0a4a52aa` |
| swift test | 11/11 (BUILD and Safety) |
| Simulator build | pass (BUILD) |
| Owner phone check | iPhone 13, internal build at `0a4a52aa`: sign-in, close and reopen (still signed in), sign-out all worked |
| CI `checks` | passed (web checks; no web code changed) |
| e2e | not needed: no web change |
| dependency-review, CodeQL | failed: the private-repo limit (board #98), not findings; merged on the owner's word after the Desk named both reds |
| Live health after merge | `/api/health`, `/`, `/login`, `/signup` all 200 |

## What is live and what isn't

- On main: the native app's source. Nothing on the website changed.
- Not in the store: the app runs only as an internal build on the owner's phone. TestFlight and the App Store are out of scope until the owner says the prototype works ([goal.md](../goal.md)).
- Still to ship: the Terms screen (#785), the site look (#786) and the icon (#788).

mobile-next: `cb8a08f8` (holds `f3864de7` and the desktop List try-it `965acfa8`), preview `dpl_2aQi42KRTRZDKmBquGnpAaUNj8XK`, test link repointed.
Rollback target: production deploy `dpl_8VuV7HGeXsAsR8usr4mFdzLcHSSt` (merge `e946dbd5`, Vercel Instant Rollback), or a revert PR.
