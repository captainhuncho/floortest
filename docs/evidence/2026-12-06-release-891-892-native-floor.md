# Release 5–6 Dec 2026: the native Floor finished (#891, #899, #903, #895, #902, #900, #901, #892) and the smoke script (#896)

## Build

Nine merges to production, one at a time, each on the owner's own "ship it N" typed in the Desk. Before each merge the
Desk checked that the PR head on GitHub was the exact sha Safety had cleared (Safety confirmed each clear directly
with the Desk), that CI `checks` passed on it, and that `main` had not moved since the clear. After each ship the
next PR had `main` merged in (a normal merge, never a rebase) and was cleared again. This report is written afterwards
from a branch off main `634ce1f0`.

Two report-only or evidence-only PRs shipped between them and get one line each, as the 28–29 Oct rule asks:

- Restore drill evidence (#897, merge `ed980043`, 5 Dec 22:04Z): one file, `docs/evidence/2026-12-05-restore-drill.md`.
- Release report for #890 and #887 (#898, merge `5003870d`, 5 Dec 23:34Z): that report and the "What is live" update in
  `docs/PROJECT_HANDOFF.md`. mobile-next after it: `e81f35ab` (the handoff conflict was resolved by taking main's line).

## What shipped

| PR | What | Head | Merge | Production deploy |
|---|---|---|---|---|
| #891 | Native Floor: a bold new-track banner, a one-line week summary, and the link card without the sender note | `101d2f11` | `c6c406b1` | `dpl_5MBJfUu6LMbuxk5sxrJwdhnEg1VR` |
| #896 | The smoke script (`scripts/smoke.ts`) follows today's send rules; the 5 Dec restore drill is recorded in `docs/operations.md`, `docs/14. Testing & QA.md` and the handoff | `fc0eb48b` | `00ede085` | `dpl_HSiisqLRqsUczrqXMhLxgqxr8sK1` |
| #899 | Native Floor re-reads when the app comes back to the front and every minute while it is open, so new tracks show without a pull | `53f2d92b` | `282fc567` | `dpl_FZCfU6ehUA2hWQaC7HSdjfQ9M4k8` |
| #903 | Native: a collection tapped on the Floor opens inside the Collections tab | `6cecf009` | `12be1864` | `dpl_A93f13BJqiZh37rC5rTeEttYQvjN` |
| #895 | The Beta tag is removed in the native app only; the website keeps it for now (owner: "1, keep BETA on the website for now") | `d33bfa9d` | `be69d301` | `dpl_BDHussMEkDo3kFRc6pnf24p8UGkZ` |
| #902 | Native Prepare uses the standard button (the crate button); Played it out moves into the ••• menu | `77fbc717` | `8abb8ce5` | `dpl_8v2qckBtiehAQ2LrR2eSCJAqcqcZ` |
| #900 | Plan line in Your link (native): "Free plan · 2 of 20 tracks" under the link, amber from 80% full, no tap yet. `GET /api/v1/me` gains `planName`. Red lane | `2e6f54c0` | `644e9225` | `dpl_FWStgoGXdyJrtdWuWdjHXhWGPiqb` |
| #901 | Tidy of the native Floor code, no visible change | `7e440a87` | `d9f3f032` | `dpl_AiV2xCMSpae8moBm5pKjP18q6VL2` |
| #892 | Native Floor: an Open for tracks switch and the callout line on Your link. Red lane | `9824c48c` | `634ce1f0` | `dpl_8d5svw9H6YxsGHqKJYb9nAJo836T` |

## Checks

Every merge below was verified by Safety after it landed: the merge has the two parents listed, its tree equals the
merge-tree of those parents and the cleared head's tree, there is no AI trailer, the production deploy is READY on the
merge sha with `floortest.app` pointing to it, and `/`, `/api/health`, `/login` and `/signup` return 200. Each
mobile-next merge was verified the same way (parents, tree equals merge-tree, preview READY and aliased).

### Floor link card and week summary (#891)

| Check | Result |
|---|---|
| Merge | `c6c406b1`, parents `ed980043` and `101d2f11`, tree `171889d3`, 5 Dec 22:51Z |
| Safety | passed: CLEAR at `101d2f11`, confirmed directly with the Desk |
| CI `checks` | passed on `101d2f11` (run 47575275806) |
| Swift tests | passed: 227/227 (BUILD) |
| e2e | native only, no e2e (Safety) |
| Owner try | passed: on his iPhone, "1, good"; the Swift code was unchanged since that try |
| mobile-next | `ff075623` (parents `0b201964` and `c6c406b1`), preview `dpl_HDpiGpPxF7c49aZYKYCKwEda4Aqr` |
| Rollback | `ed980043` |

### Smoke script and restore drill record (#896)

| Check | Result |
|---|---|
| Merge | `00ede085`, parents `5003870d` and `fc0eb48b`, tree `2b773aa2`, 5 Dec 23:54Z |
| Clear | Safety wrote this PR, so BACKEND's YES at `fc0eb48b` is the clear (it replaced an earlier YES at `662fa1cd`) |
| CI `checks` | passed on `fc0eb48b` (run 47583460792) |
| e2e | not run: no runtime change (the smoke script and three docs) |
| Owner try | not needed: nothing visible changes |
| mobile-next | `d6da3c29` (parents `e81f35ab` and `00ede085`), preview `dpl_CpWdWYp7AcfiTwqWsPncMgqToQSV` |
| Rollback | `5003870d` |

### Floor re-reads on return and every minute (#899)

| Check | Result |
|---|---|
| Merge | `282fc567`, parents `00ede085` and `53f2d92b`, tree `c3ad59bb`, 6 Dec 00:22Z |
| Safety | passed: CLEAR at `53f2d92b`, confirmed directly with the Desk. The 60-second loop stops when the screen is left or the app goes to the background, never overlaps loads, does not retry tightly on errors, and makes about 60 sets of 5 GETs an hour, inside the 600 an hour limits |
| CI `checks` | passed on `53f2d92b` (run 47585293131) |
| e2e | native only, no e2e (Safety) |
| Owner try | passed: on `try/native-5dec-b`, with the same Swift code; a second track landed in the Inbox card without a pull |
| mobile-next | `7b5991a6` (parents `d6da3c29` and `282fc567`), preview `dpl_41ADnjqvFW8a8Z4r4LBnRWreXJBw` |
| Rollback | `00ede085` |

### Collection tab (#903)

| Check | Result |
|---|---|
| Merge | `12be1864`, parents `282fc567` and `6cecf009`, tree `b548eb72`, 6 Dec 04:24Z |
| Safety | passed: CLEAR at `6cecf009`, confirmed directly with the Desk. Parents `ace07e17` (cleared) and `282fc567`; only the `receiver.md` resolve differed, with no conflict markers |
| CI `checks` | passed on `6cecf009` (run 47605424482) |
| e2e | native only, no e2e (Safety) |
| Owner try | passed: `FloorView.swift` is byte-identical to the try build `8f35b936` |
| mobile-next | `311be903` (parents `7b5991a6` and `12be1864`), preview `dpl_5TuRjZqG9YZgVg4KUX4YcZMdpCXA` |
| Rollback | `282fc567` |

The owner pushed the branch himself; his first push did not land, and the second (`ace07e17..6cecf009`) did.

### Beta tag removed in the app only (#895)

| Check | Result |
|---|---|
| Merge | `be69d301`, parents `12be1864` and `d33bfa9d`, tree `22c8c4db`, 6 Dec 04:51Z |
| Safety | passed: CLEAR at `d33bfa9d`, confirmed directly with the Desk. Against main it changes `docs/04-design.md`, `AppLogo.swift` and `Theme.swift` only |
| CI `checks` | passed on `d33bfa9d` (run 47609420033) |
| e2e | native only, no web change, no e2e (Safety) |
| Owner try | passed: the Swift files equal the try build; renders OK (hub) |
| mobile-next | `09faecb7` (parents `311be903` and `be69d301`), preview `dpl_A9vgLFpHuu1mvrUUHQVwA3hjcFTR` |
| Rollback | `12be1864` |

### Crate button in Prepare (#902)

| Check | Result |
|---|---|
| Merge | `8abb8ce5`, parents `be69d301` and `77fbc717`, tree `a9b74b97`, 6 Dec 09:48Z |
| Safety | passed: CLEAR at `77fbc717`, confirmed directly with the Desk. Parents `9a50688f` (cleared) and `be69d301`; native only (`PrepareSendView.swift` and `receiver.md`) |
| CI `checks` | passed on `77fbc717` (run 47634302250) |
| Swift tests | passed: 227 (BUILD) |
| e2e | native only, no e2e (Safety) |
| Owner try | passed: `PrepareSendView` in the try build `0e9a7536` is byte-identical to `77fbc717`. His "ship 902" in BUILD was not counted; he typed "ship it 902" in the Desk |
| mobile-next | `a16be9a7` (parents `09faecb7` and `8abb8ce5`), preview `dpl_DBA4Vc6t1hhb7TJMrD39K5vR6XPz` |
| Rollback | `be69d301` |

Parked follow-up: larger text sizes on this screen (board #333, `build/native-tab-refresh`).

### Plan line in Your link (#900, red lane)

| Check | Result |
|---|---|
| Owner's red-lane yes | given in the Desk: "1" to "Should the plan line go ahead?", then "ship it 900" |
| Merge | `644e9225`, parents `8abb8ce5` and `2e6f54c0`, tree `bc28ae40`, 6 Dec 10:35Z |
| Safety | passed: CLEAR at `2e6f54c0`, confirmed directly with the Desk. Parents `149dd9f2` (cleared) and `8abb8ce5` |
| CI `checks` | passed on `2e6f54c0` (run 47635355070) |
| Tests | Swift 231 (BUILD); `tests/api-v1-me.test.ts` checks `plan`, `planName`, `used` and `limit` for the signed-in person |
| e2e | passed: 143 passed, 1 skipped, 0 failed, on `2e6f54c0` (BUILD, reported via the hub; Safety did not rerun it) |
| Owner try | passed: a layout try on the simulator, then a local-server try (web `2e6f54c0` on localhost with seed data, demo account) showing "Free plan · 6 of 20 tracks" under the link |
| Live API | passed: `/api/v1/me` returns 401 signed out and 401 with a bad bearer token (Safety) |
| mobile-next | `59ea81b1` (parents `a16be9a7` and `644e9225`), preview `dpl_51uAMpUaPeuCJP8R19yig3qVd5J5` |
| Rollback | `8abb8ce5` |

The count is every track on the desk; there is no monthly reset. Showing the plan changes nothing anyone can do or pay.

### Floor tidy (#901)

| Check | Result |
|---|---|
| Merge | `d9f3f032`, parents `644e9225` and `7e440a87`, tree `88b01225`, 6 Dec 10:48Z |
| Safety | passed: CLEAR at `7e440a87`, confirmed directly with the Desk. Parents `e5e587c1` (cleared) and `644e9225` |
| CI `checks` | passed on `7e440a87` (run 47639506575) |
| Swift tests | passed: 227 (BUILD) |
| e2e | native only, no e2e (Safety) |
| Owner try | the exact `7e440a87` build, pointed at production, was on the simulator for his on-screen check before he typed "ship it 901" |
| mobile-next | `841a4911` (parents `59ea81b1` and `d9f3f032`), preview `dpl_GwB5kkstSXPcSxNBMtfLuE1nFX3A` |
| Rollback | `644e9225` |

Labelled `lane:auto`; it still waited for the owner's own "ship it", under the 14 Nov ship hold.

### Open for tracks switch (#892, red lane)

| Check | Result |
|---|---|
| Owner's red-lane yes | given in the Desk: "yes 892", then "ship it 892". His earlier "1, ship the switch now, hint after" was typed in BUILD and not counted |
| Merge | `634ce1f0`, parents `d9f3f032` and `9824c48c`, tree `00f1391d`, 6 Dec 10:59Z |
| Safety | passed: CLEAR at `9824c48c`, confirmed directly with the Desk. Parents `363eb533` (cleared) and `d9f3f032`, no hand resolution. Outside `mobile/` only `docs/product/receiver.md` changes |
| CI `checks` | passed on `9824c48c` (run 47640584599) |
| Swift tests | passed: 242 (BUILD) |
| e2e | no web code, no e2e (Safety) |
| Owner try | The hub reported the owner tried `363eb533`'s native code on the localhost sim ("tried both"). An earlier BUILD try, `b2dde2e0`, pointed at production on the owner's test account (mawuko). Which was final is not verified by Safety |
| Emails | reviewed by Safety: turning the link back on sends the real reopen email only to senders who confirmed, and each at most once |
| Live API | passed: `/api/v1/settings/receiving` returns 401 signed out (Safety) |
| mobile-next | `3c8a7cee` (parents `841a4911` and `634ce1f0`), tree `d59856e2`, preview `dpl_CaQJwe8a4FVrFNvNaEen45CUWu2V` |
| Rollback | `d9f3f032` |

## Status

- On main `634ce1f0`: the native Floor is finished for this round. Banner, week summary and link card; re-reads on
  return and every minute; collections open in the Collections tab; no Beta tag in the app; the standard Prepare button;
  the plan line; and the Open for tracks switch. These reach the owner's devices with the next internal build. The
  website keeps its Beta tag.
- mobile-next: `3c8a7cee`, holding main `634ce1f0`.
- Paused: the Queue card message (#872) waits until after the code debloat the owner chose next.
- Parked: larger text sizes on the Prepare screen and on the tabs (`build/native-tab-refresh`, board #333).

## Rollback

- Each PR: revert PR, or Vercel Instant Rollback to the deploy of the merge before it (the rollback row in each
  section). The last good version before #892 is `d9f3f032` (`dpl_AiV2xCMSpae8moBm5pKjP18q6VL2`).
- `planName` in `/api/v1/me` is additive; older app builds ignore it.
- No migrations.
