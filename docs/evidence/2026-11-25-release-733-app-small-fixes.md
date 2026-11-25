# Release: #733, iPhone app small fixes: passkeys, no Google in Settings, cover cap, team ID (25 Nov 2026)

Passkeys can work inside the phone app: the app now carries the `webcredentials:floortest.app` entitlement and the site
serves `/.well-known/apple-app-site-association`. Settings → Security hides Google sign-in inside the app (login and
sign-up already did). Also the lock-screen cover size cap, the Apple team ID in the iOS project, and a test dot-folder
fix. 11 files, +112 −6, no migrations, no new packages. App-only behaviour: the app loads production, so it can only be
checked on the phone once live. The owner said "ship it #733" in the Desk.

| Item | Value |
|---|---|
| PR | #733 |
| Head | `f4a0d58e` (`bd5e99e1` with main merged) |
| Merge commit | `a56fda29` |
| Production deploy | `dpl_6tRjcntM71cNTG9qdrDhFyMp7VPH`, ready |
| Rollback target | `dpl_J4pbN9x8YxML7EAzddHgQ8537uub` (`b74bbc20`, #734), the last live deploy before it |

## Checks
| Check | Commit | Result |
|---|---|---|
| CI: checks (runs `audit:prod`), CodeQL (Analyze), dependency-review, Vercel | `f4a0d58e` | all green; GitHub CLEAN, not a draft |
| Lint | `f4a0d58e` | 0 errors (5 old warnings) |
| Typecheck | `bd5e99e1` | passed (the merge of main added no type changes to #733's files) |
| Unit | `f4a0d58e` | 1099 passed, 0 failed |
| e2e | `f4a0d58e` | 133 passed, 1 skipped, 1 failed: `getting-started.spec.ts:51`, a race in main's tour save (`markTourSeen` not awaited), not in #733's diff; that file rerun on the same head passed 2/2. Follow-up: hub board #55 |
| Safety review | `f4a0d58e` | cleared |
| Health `/api/health`, `/`, `/login`, `/signup` | production | 200, 200, 200, 200 |
| AASA `https://floortest.app/.well-known/apple-app-site-association` | production | 200, `application/json`, `{"webcredentials":{"apps":["2TD2SFUJGR.app.floortest"]}}` |

## Other releases since the last code report
- #736 docs: old floortest.imullar.com domain removed (Backend): merge `e772c54b`, deploy `dpl_4YLndycSgpYvcfhstrjRCxggd1qx`.
- #735, report for #734: not merged yet.

## After the merge
`main` merged into `mobile-next` as `3f647269`; the test link is repointed to its preview.

## Live versus unfinished
Live: as before, plus the passkey entitlement and AASA, and Google hidden in the app's Settings. Unfinished: passkey
sign-in in the app waits on the owner (Associated Domains on App ID `app.floortest`, a fresh build to the iPhone, then a
passkey sign-in; Apple's CDN may take up to a day to fetch the AASA); the "From Mail" code check on the iPhone (board #94);
the tour-save race (hub #55); the lock-screen time "--:--" (board #88).
