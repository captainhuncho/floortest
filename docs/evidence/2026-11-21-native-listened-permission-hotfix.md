# Native Listened permission hotfix — 21 November 2026

## Symptom

The first production iPhone receipt run generated five `permission denied for table site_content` incidents. Playback check-ins reached the native endpoint, but the sender receipt remained Delivered.

## Cause and correction

`ownedTrack` had already checked the exact track and desk under person-scoped row-level security. The route then kept the `ft_person` role active for `recordListen`, although the one-time signal legitimately reads shared email copy and writes system outbox rows. Tables without person policies correctly refused that access.

The route now ends the restricted scope after the ownership lookup and calls the existing receipt service with the already validated track. No table permission was widened. A source-boundary regression test requires the RLS ownership lookup, forbids `asPerson` around receipt generation, and requires the direct `recordListen` call.

## Verification

| Gate | Result |
|---|---|
| Focused listened and boundary tests | 4 passed, 0 failed |
| TypeScript | passed |
| Lint | 0 errors; 5 unchanged warnings |
| Permission audit | passed: 86 tables protected; per-person rules on 20 |
| Full backend suite | 1,094 passed, 0 failed |
| Production build | passed |
| End-to-end release suite | 134 passed, 1 intentionally skipped, 0 failed |

Production proof still requires one continuous playback past 30 seconds, exactly one Listened receipt, no new permission incident, and no second receipt on replay.
