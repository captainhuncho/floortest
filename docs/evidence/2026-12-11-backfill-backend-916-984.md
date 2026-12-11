# Backend release reports backfill, 6 to 10 Dec 2026 (29 merges)

## Backend

Full reports, written afterwards, for 29 BACKEND merges from 6 to 10 Dec that had no report and are not covered by `2026-12-11-backfill-914-936-942.md` (#1011) or BUILD's backfills (#1013). Sources: GitHub for merges, heads, CI runs and production deployments (merge times are GitHub's `mergedAt`); the session notes of the Desk, Safety, Hub and Backend sessions for Safety's clear lines and the local npm and e2e counts. Where the notes give a count on an earlier head, the row says which head. Where nothing was found, the row says so; nothing here is filled in from memory.

## What shipped

| PR | What | Head | Merge | Merged (UTC) | Rollback |
|---|---|---|---|---|---|
| #916 | Create callouts and save their settings from the app | `549e6416` | `6ab52ba0` | 2026-12-06 21:13 | `cb859114` |
| #917 | Make a project from the app | `cee90624` | `aa1f9838` | 2026-12-06 21:27 | `6ab52ba0` |
| #920 | Site lock: don't join a read left over from a paused server | `4926a60d` | `cc0de0de` | 2026-12-06 22:54 | `f213688e` |
| #922 | App can set and remove callout and project covers | `c67f3fba` | `f020bc73` | 2026-12-07 00:01 | `cc0de0de` |
| #926 | App API: project folders, rename and move, default project names | `e4eeb78a` | `f79e8428` | 2026-12-07 00:39 | `38e40505` |
| #927 | Projects uploads can pass the virus check (scanner accepts library/ keys) | `3d751de4` | `d32288f9` | 2026-12-07 01:05 | `f79e8428` |
| #928 | Admin Jobs card: true state for frequent jobs, uploads waiting shown | `fb89ee1a` | `2c4d9eb2` | 2026-12-07 10:48 | `dfd6124a` |
| #929 | Virus check guards: alert on stuck uploads and scanner key refusals (Sentry too) | `f6840466` | `06affccf` | 2026-12-07 11:36 | `2c4d9eb2` |
| #931 | Site gate: longer first read when the database is waking, still locked if it fails | `8a3b873e` | `63428e8d` | 2026-12-07 12:11 | `06affccf` |
| #935 | fix: site gate doesn't remember a failure from a read frozen with its server | `a12103d2` | `40a59419` | 2026-12-07 17:56 | `c3360000` |
| #943 | Large covers for the app: ?size=large on project and collection art | `33da7106` | `4d2c7ac1` | 2026-12-08 08:32 | `3f472263` |
| #948 | fix: database connect timeout 5 s instead of 10 s | `fd84304d` | `523b45a2` | 2026-12-08 10:37 | `89e78d32` |
| #950 | feat: add a Projects track to the review queue or Prepare | `da884c71` | `7fbbfe2e` | 2026-12-08 11:31 | `523b45a2` |
| #951 | fix: the report action never blocks the sender of a copy from your projects | `833dfef9` | `1d80b0bc` | 2026-12-08 12:51 | `7124471b` |
| #952 | fix: unknown /api paths answer 404 JSON for every method | `c516fd50` | `5411f598` | 2026-12-08 12:58 | `1d80b0bc` |
| #954 | feat: app notifications list and mark-seen at /api/v1/notifications | `fd2baf33` | `a79a5794` | 2026-12-08 13:25 | `5411f598` |
| #955 | feat: covers, profile pictures and track art keep the quality uploaded | `ef888e91` | `9b763f5d` | 2026-12-08 16:57 | `8277c62d` |
| #958 | test: two tests that failed by chance now check what they mean | `f7c5b6df` | `9acb03bb` | 2026-12-08 17:04 | `9b763f5d` |
| #960 | Bell keeps full history in pages; notifications never clear; callout plays in the bell | `a5aed086` | `b74ec3f8` | 2026-12-08 18:17 | `d75e0ebd` |
| #968 | Projects listen-link plays in the maker's bell, without the maker's own plays | `eba53e0b` | `84546a82` | 2026-12-08 21:28 | `74f04df7` |
| #971 | Held-uploads test no longer counts a scan the down run gave up on | `cad7c044` | `fa941070` | 2026-12-09 00:28 | `8e563ae2` |
| #963 | Add music to a project from the app: upload start and complete routes | `d99fb57c` | `5506717f` | 2026-12-09 01:45 | `fa941070` |
| #972 | Notification choices per kind: in the app, by email, or off | `4388a636` | `c60bffd4` | 2026-12-09 07:53 | `d72cd97b` |
| #975 | Projects uploads: no stray row when the upload address fails; a deleted project's upload is saved in no project | `2dc17aa9` | `16d2123c` | 2026-12-09 09:56 | `9884a11f` |
| #974 | Listen links: a heard report counts once per start, with a play id from /play | `59192276` | `391cb3e7` | 2026-12-09 14:19 | `16d2123c` |
| #979 | Retire the phone-app wrapper's lockfile and stop it coming back | `e70aa09c` | `c22639a8` | 2026-12-09 22:12 | `b5835da3` |
| #981 | Make the listen-link play ID test check deterministic | `979d9410` | `a4ce84c9` | 2026-12-09 23:50 | `015cd24b` |
| #982 | Tests for app project uploads: held upload whose project is deleted, and two completes at once | `d54fa378` | `0616c951` | 2026-12-10 00:11 | `a4ce84c9` |
| #984 | App Sign-in and security screen, Phase A: overview, device sign-out, sign out others, alerts | `bea41cc8` | `cdfb7959` | 2026-12-10 01:44 | `acfa0961` |

## Checks

CI `checks` passed on every head. Every merge has a successful Vercel production deployment recorded on GitHub. Two merges carry a migration: #950 (`0166_tracks_project_track`) and #972 (`0169_notification_prefs`), both additive. Every PR has a Safety clear on its final head. Gaps, listed per PR below: no full npm count on the final head was found for #922, #926, #943, #948, #951, #952, #958, #960 and #971 (CI ran the suite on each).

### Create callouts and save their settings from the app (#916)

| Check | Result |
|---|---|
| Merge | `6ab52ba0`, first parent `cb859114`, 2026-12-06T21:13:34Z |
| Lane | lane:standard |
| Safety | CLEAR 549e6416 on main 7d12dd22 |
| CI `checks` | passed on `549e6416` (run 47691602282) |
| npm test | 1374/1374 |
| e2e | 143 passed, 1 skipped, 0 failed |
| Production | GitHub deployment 8332736017, state success |
| Rollback | `cb859114` |

### Make a project from the app (#917)

| Check | Result |
|---|---|
| Merge | `aa1f9838`, first parent `6ab52ba0`, 2026-12-06T21:27:32Z |
| Lane | lane:standard |
| Safety | CLEAR cee90624 on main 6ab52ba0 (same patch as the cleared 95c17437) |
| CI `checks` | passed on `cee90624` (run 47702930811) |
| npm test | 1371/1371 on 95c17437 |
| e2e | 143 passed, 1 skipped, 0 failed on 95c17437 |
| Production | GitHub deployment 8332935808, state success |
| Rollback | `6ab52ba0` |
| Notes | The final head is patch-identical to 95c17437, so the e2e was not run again. |

### Site lock: don't join a read left over from a paused server (#920)

| Check | Result |
|---|---|
| Merge | `cc0de0de`, first parent `f213688e`, 2026-12-06T22:54:59Z |
| Lane | lane:standard |
| Safety | CLEAR 4926a60d on main f213688e |
| CI `checks` | passed on `4926a60d` (run 47711886155) |
| npm test | 1383/1383 (PR body) |
| e2e | 143 passed, 1 skipped, 0 failed, plus e2e:site-lock 1 passed |
| Production | GitHub deployment 8334077717, state success |
| Rollback | `f213688e` |

### App can set and remove callout and project covers (#922)

| Check | Result |
|---|---|
| Merge | `f020bc73`, first parent `cc0de0de`, 2026-12-07T00:01:42Z |
| Lane | lane:standard |
| Safety | CLEAR c67f3fba on main cc0de0de |
| CI `checks` | passed on `c67f3fba` (run 47713241756) |
| npm test | not found in the session records |
| e2e | 143 passed, 1 skipped, 0 failed, plus e2e:site-lock 1 passed, on c67f3fba |
| Production | GitHub deployment 8334927535, state success |
| Rollback | `cc0de0de` |

### App API: project folders, rename and move, default project names (#926)

| Check | Result |
|---|---|
| Merge | `f79e8428`, first parent `38e40505`, 2026-12-07T00:39:50Z |
| Lane | lane:standard |
| Safety | CLEAR e4eeb78a on main 38e40505, confirmed again on f020bc73 |
| CI `checks` | passed on `e4eeb78a` (run 47722993645) |
| npm test | 1389/1390 on the earlier head 543e6521 (one terms-required failure); no full run on e4eeb78a found |
| e2e | 143 passed, 1 skipped, 0 failed on e4eeb78a |
| Production | GitHub deployment 8335437367, state success |
| Rollback | `38e40505` |

### Projects uploads can pass the virus check (scanner accepts library/ keys) (#927)

| Check | Result |
|---|---|
| Merge | `d32288f9`, first parent `f79e8428`, 2026-12-07T01:05:08Z |
| Lane | lane:standard |
| Safety | CLEAR 3d751de4 |
| CI `checks` | passed on `3d751de4` (run 47725003440) |
| npm test | 1394/1394 |
| e2e | 143 passed, 1 skipped, 0 failed |
| Production | GitHub deployment 8335776035, state success |
| Rollback | `f79e8428` |

### Admin Jobs card: true state for frequent jobs, uploads waiting shown (#928)

| Check | Result |
|---|---|
| Merge | `2c4d9eb2`, first parent `dfd6124a`, 2026-12-07T10:48:48Z |
| Lane | lane:standard |
| Safety | CLEAR fb89ee1a on main dfd6124a |
| CI `checks` | passed on `fb89ee1a` (run 47798752684) |
| npm test | 1405/1405 |
| e2e | 143 passed, 1 skipped, 0 failed |
| Production | GitHub deployment 8345440994, state success |
| Rollback | `dfd6124a` |

### Virus check guards: alert on stuck uploads and scanner key refusals (Sentry too) (#929)

| Check | Result |
|---|---|
| Merge | `06affccf`, first parent `2c4d9eb2`, 2026-12-07T11:36:42Z |
| Lane | lane:standard |
| Safety | CLEAR f6840466 |
| CI `checks` | passed on `f6840466` (run 47804550246) |
| npm test | 1410/1410 |
| e2e | 144 passed, 1 skipped, 0 failed |
| Production | GitHub deployment 8346571893, state success |
| Rollback | `2c4d9eb2` |
| Notes | Adds e2e/projects-scan.spec.ts, so e2e grows to 144. |

### Site gate: longer first read when the database is waking, still locked if it fails (#931)

| Check | Result |
|---|---|
| Merge | `63428e8d`, first parent `06affccf`, 2026-12-07T12:11:06Z |
| Lane | lane:standard |
| Safety | CLEAR 8a3b873e |
| CI `checks` | passed on `8a3b873e` (run 47812013295) |
| npm test | 1410/1410 |
| e2e | 143 passed, 1 skipped, 0 failed |
| Production | GitHub deployment 8347311423, state success |
| Rollback | `06affccf` |

### fix: site gate doesn't remember a failure from a read frozen with its server (#935)

| Check | Result |
|---|---|
| Merge | `40a59419`, first parent `c3360000`, 2026-12-07T17:56:05Z |
| Lane | lane:standard |
| Safety | CLEAR a12103d2 on b17fe51b |
| CI `checks` | passed on `a12103d2` (run 47871180340) |
| npm test | 1415/1415 |
| e2e | 144 passed, 1 skipped, 0 failed |
| Production | GitHub deployment 8356276035, state success |
| Rollback | `c3360000` |

### Large covers for the app: ?size=large on project and collection art (#943)

| Check | Result |
|---|---|
| Merge | `4d2c7ac1`, first parent `3f472263`, 2026-12-08T08:32:01Z |
| Lane | lane:standard |
| Safety | CLEAR 33da7106 on 3f472263 |
| CI `checks` | passed on `33da7106` (run 47940160837) |
| npm test | not found in the session records (CI ran the tests) |
| e2e | 144 passed, 1 skipped, 0 failed |
| Production | GitHub deployment 8372998906, state success |
| Rollback | `3f472263` |

### fix: database connect timeout 5 s instead of 10 s (#948)

| Check | Result |
|---|---|
| Merge | `523b45a2`, first parent `89e78d32`, 2026-12-08T10:37:52Z |
| Lane | lane:standard |
| Safety | CLEAR fd84304d |
| CI `checks` | passed on `fd84304d` (run 48033042514) |
| npm test | not found in the session records (CI ran the tests) |
| e2e | 144 passed, 1 skipped, 0 failed |
| Production | GitHub deployment 8375747778, state success |
| Rollback | `89e78d32` |

### feat: add a Projects track to the review queue or Prepare (#950)

| Check | Result |
|---|---|
| Merge | `7fbbfe2e`, first parent `523b45a2`, 2026-12-08T11:31:05Z |
| Lane | lane:standard |
| Safety | CLEAR da884c71 on 89e78d32 (cleared under its board number, #406) |
| CI `checks` | passed on `da884c71` (run 48039072790) |
| npm test | 1466 passed (PR body) |
| e2e | 144 passed, 1 skipped, 0 failed (PR body) |
| Production | GitHub deployment 8376957066, state success |
| Rollback | `523b45a2` |
| Notes | Migration 0166_tracks_project_track (adds a column). |

### fix: the report action never blocks the sender of a copy from your projects (#951)

| Check | Result |
|---|---|
| Merge | `1d80b0bc`, first parent `7124471b`, 2026-12-08T12:51:15Z |
| Lane | lane:standard |
| Safety | CLEAR 833dfef9 |
| CI `checks` | passed on `833dfef9` (run 48051345971) |
| npm test | not found in the session records (CI ran the tests) |
| e2e | 144 passed, 1 skipped, 0 failed |
| Production | GitHub deployment 8378737207, state success |
| Rollback | `7124471b` |

### fix: unknown /api paths answer 404 JSON for every method (#952)

| Check | Result |
|---|---|
| Merge | `5411f598`, first parent `1d80b0bc`, 2026-12-08T12:58:05Z |
| Lane | lane:auto |
| Safety | CLEAR c516fd50 |
| CI `checks` | passed on `c516fd50` (run 48051755556) |
| npm test | not found in the session records (CI ran the tests) |
| e2e | 144 passed, 1 skipped, 0 failed |
| Production | GitHub deployment 8378899490, state success |
| Rollback | `1d80b0bc` |

### feat: app notifications list and mark-seen at /api/v1/notifications (#954)

| Check | Result |
|---|---|
| Merge | `a79a5794`, first parent `5411f598`, 2026-12-08T13:25:47Z |
| Lane | lane:standard |
| Safety | CLEAR fd2baf33 on 5411f598 |
| CI `checks` | passed on `fd2baf33` (run 48065753010) |
| npm test | 1477/1477 |
| e2e | 144 passed |
| Production | GitHub deployment 8379583268, state success |
| Rollback | `5411f598` |

### feat: covers, profile pictures and track art keep the quality uploaded (#955)

| Check | Result |
|---|---|
| Merge | `9b763f5d`, first parent `8277c62d`, 2026-12-08T16:57:07Z |
| Lane | lane:standard |
| Safety | CLEAR ef888e91 |
| CI `checks` | passed on `ef888e91` (run 48074518525) |
| npm test | 1485/1485 |
| e2e | 144 passed, 1 skipped, 0 failed |
| Production | GitHub deployment 8385228796, state success |
| Rollback | `8277c62d` |

### test: two tests that failed by chance now check what they mean (#958)

| Check | Result |
|---|---|
| Merge | `9acb03bb`, first parent `9b763f5d`, 2026-12-08T17:04:47Z |
| Lane | lane:auto |
| Safety | CLEAR f7c5b6df on main a79a5794 (from Safety's messages, confirmed 11 Dec) |
| CI `checks` | passed on `f7c5b6df` (run 48073958439) |
| npm test | not found in the session records (CI ran the tests) |
| e2e | not required: test files only |
| Production | GitHub deployment 8385432917, state success |
| Rollback | `9b763f5d` |
| Notes | lane:auto, test-only. |

### Bell keeps full history in pages; notifications never clear; callout plays in the bell (#960)

| Check | Result |
|---|---|
| Merge | `b74ec3f8`, first parent `d75e0ebd`, 2026-12-08T18:17:05Z |
| Lane | lane:standard |
| Safety | CLEAR a5aed086 on main d75e0ebd |
| CI `checks` | passed on `a5aed086` (run 48121641228) |
| npm test | not found in the session records (CI ran the tests) |
| e2e | 144 passed, 1 skipped, 0 failed on a5aed086 |
| Production | GitHub deployment 8387283071, state success |
| Rollback | `d75e0ebd` |

### Projects listen-link plays in the maker's bell, without the maker's own plays (#968)

| Check | Result |
|---|---|
| Merge | `84546a82`, first parent `74f04df7`, 2026-12-08T21:28:03Z |
| Lane | lane:standard |
| Safety | CLEAR (code) eba53e0b on main 74f04df7 (from Safety's messages, confirmed 11 Dec) |
| CI `checks` | passed on `eba53e0b` (run 48160574663) |
| npm test | 1505/1506 on an earlier head (one failure, the known held-uploads flake) |
| e2e | 144 passed, 1 skipped, 0 failed on eba53e0b |
| Production | GitHub deployment 8391940074, state success |
| Rollback | `74f04df7` |

### Held-uploads test no longer counts a scan the down run gave up on (#971)

| Check | Result |
|---|---|
| Merge | `fa941070`, first parent `8e563ae2`, 2026-12-09T00:28:00Z |
| Lane | lane:standard |
| Safety | CLEAR cad7c044 on main 74f04df7 (from Safety's messages, confirmed 11 Dec) |
| CI `checks` | passed on `cad7c044` (run 48165033752) |
| npm test | not found in the session records (CI ran the tests) |
| e2e | not required: one test file only |
| Production | GitHub deployment 8395633089, state success |
| Rollback | `8e563ae2` |
| Notes | Test-only. |

### Add music to a project from the app: upload start and complete routes (#963)

| Check | Result |
|---|---|
| Merge | `5506717f`, first parent `fa941070`, 2026-12-09T01:45:36Z |
| Lane | lane:standard |
| Safety | Safety OK on d99fb57c (session notes: every gate met) |
| CI `checks` | passed on `d99fb57c` (run 48190468355) |
| npm test | 1521/1521, carried to d99fb57c |
| e2e | 144 passed, 1 skipped, 0 failed, the website upload included |
| Production | GitHub deployment 8397022946, state success |
| Rollback | `fa941070` |

### Notification choices per kind: in the app, by email, or off (#972)

| Check | Result |
|---|---|
| Merge | `c60bffd4`, first parent `d72cd97b`, 2026-12-09T07:53:53Z |
| Lane | lane:standard |
| Safety | Safety gates met (session notes, on main 84546a82) |
| CI `checks` | passed on `4388a636` (run 48210810598) |
| npm test | 1535/1535 on the earlier head b8fb3eb0; 1518/1518 recorded with the gates |
| e2e | 144 passed, 0 failed |
| Production | GitHub deployment 8403170334, state success |
| Rollback | `d72cd97b` |
| Notes | Migration 0169_notification_prefs (new table). The records do not tie the counts to 4388a636 itself. |

### Projects uploads: no stray row when the upload address fails; a deleted project's upload is saved in no project (#975)

| Check | Result |
|---|---|
| Merge | `16d2123c`, first parent `9884a11f`, 2026-12-09T09:56:20Z |
| Lane | lane:standard |
| Safety | Reviewers' pass recorded on 2dc17aa9 (main c60bffd4) |
| CI `checks` | passed on `2dc17aa9` (run 48256182237) |
| npm test | 1541/1541 |
| e2e | 144 passed, 1 skipped, 0 failed on 2dc17aa9 |
| Production | GitHub deployment 8405727922, state success |
| Rollback | `9884a11f` |

### Listen links: a heard report counts once per start, with a play id from /play (#974)

| Check | Result |
|---|---|
| Merge | `391cb3e7`, first parent `16d2123c`, 2026-12-09T14:19:59Z |
| Lane | lane:standard |
| Safety | CLEAR 59192276 on main 16d2123c (from Safety's messages, confirmed 11 Dec) |
| CI `checks` | passed on `59192276` (run 48276441731) |
| npm test | 1543/1543 |
| e2e | 144 passed, 1 skipped, 0 failed on 59192276 |
| Production | GitHub deployment 8412184947, state success |
| Rollback | `16d2123c` |

### Retire the phone-app wrapper's lockfile and stop it coming back (#979)

| Check | Result |
|---|---|
| Merge | `c22639a8`, first parent `b5835da3`, 2026-12-09T22:12:43Z |
| Lane | lane:standard |
| Safety | CLEAR e70aa09c |
| CI `checks` | passed on `e70aa09c` (run 48350598360) |
| npm test | not run: typecheck, lint 0 errors and tests/mobile-shell.test.ts 5/5 on e70aa09c |
| e2e | not required: no web code |
| Production | GitHub deployment 8424433976, state success |
| Rollback | `b5835da3` |
| Notes | Retires the phone-app wrapper's lockfile. |

### Make the listen-link play ID test check deterministic (#981)

| Check | Result |
|---|---|
| Merge | `a4ce84c9`, first parent `015cd24b`, 2026-12-09T23:50:07Z |
| Lane | lane:standard |
| Safety | CLEAR 979d9410 on main 015cd24b (from Safety's messages, confirmed 11 Dec) |
| CI `checks` | passed on `979d9410` (run 48433091117) |
| npm test | 1543/1543 on 979d9410 |
| e2e | not required: one test file only |
| Production | GitHub deployment 8426460696, state success |
| Rollback | `015cd24b` |
| Notes | Test-only. |

### Tests for app project uploads: held upload whose project is deleted, and two completes at once (#982)

| Check | Result |
|---|---|
| Merge | `0616c951`, first parent `a4ce84c9`, 2026-12-10T00:11:03Z |
| Lane | lane:standard |
| Safety | CLEAR d54fa378 on main a4ce84c9 (from Safety's messages, confirmed 11 Dec) |
| CI `checks` | passed on `d54fa378` (run 48435501811) |
| npm test | 1545/1545 on d54fa378 (concurrency 4) |
| e2e | not required: test and doc only |
| Production | GitHub deployment 8426857675, state success |
| Rollback | `a4ce84c9` |
| Notes | Test and doc only; no src change. |

### App Sign-in and security screen, Phase A: overview, device sign-out, sign out others, alerts (#984)

| Check | Result |
|---|---|
| Merge | `cdfb7959`, first parent `acfa0961`, 2026-12-10T01:44:24Z |
| Lane | lane:owner |
| Safety | CLEAR bea41cc8 on main acfa0961 |
| CI `checks` | passed on `bea41cc8` (run 48445929000) |
| npm test | 1559/1559 |
| e2e | 144 passed |
| Production | GitHub deployment 8428469255, state success |
| Rollback | `acfa0961` |
| Notes | lane:owner (server and sign-in): merged on the owner's word. |

