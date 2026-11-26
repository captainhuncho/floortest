# Native iPhone handoff — 21 November 2026

## Owner decision

Build a real SwiftUI iPhone app. Keep the existing Capacitor app working until the native app reaches tested parity. Android remains Capacitor. Do not convert the website or duplicate the backend.

## What now exists

- Separate project: `mobile/native-ios/FloorTestNative.xcodeproj`
- Shared scheme: **FloorTest Native**
- Migration bundle id: `app.floortest.native`, so it can coexist with `app.floortest`
- iOS 16+ SwiftUI app, no Capacitor, Cordova, `WKWebView` or website rendering
- Native sign-in, optional authenticator code field, rotating refresh-token restore, Keychain storage using `AfterFirstUnlockThisDeviceOnly`, sign-out removal
- Native Floor queue, loading/empty/error states and pull-to-refresh
- `AVPlayer` playback from the server-issued short-lived audio URL
- Native Keep and Not for me actions through `/api/v1`
- Server-counted native listened reporting: play/resume plus a ten-second beat, bound to the live app session; the phone
  never supplies elapsed seconds or declares a track listened
- Dark booth / cue-lime visual start using native controls
- No database, storage or server secrets in the app

## Verified

The following command succeeds on Xcode 27.2 for both simulator architectures:

```sh
xcodebuild -project mobile/native-ios/FloorTestNative.xcodeproj \
  -scheme 'FloorTest Native' \
  -sdk iphonesimulator \
  -destination 'generic/platform=iOS Simulator' \
  CODE_SIGNING_ALLOWED=NO build
```

Additional evidence recorded on 21 November:

- Xcode automatic development signing created the `app.floortest.native` development profile.
- The signed Debug build compiled for the connected physical iPhone 13.
- `devicectl` installed and launched that build on the iPhone 13, and a follow-up process check showed the native executable still running.
- The owner visually confirmed the native sign-in screen, signed in, loaded a live Floor track and successfully exercised playback, Keep and Not for me on the iPhone 13. These actions used the live service and changed live Floor decisions.
- After a full native process termination and relaunch, the app returned directly to The Floor without another sign-in. This manually verifies Keychain session persistence plus the refresh-token restore/rotation path against the live service.
- A dedicated live test account was created with two-step sign-in enabled. On the physical iPhone 13, the native app requested and accepted its six-digit authenticator code and completed sign-in.
- On the test account, Sign out immediately returned to the sign-in screen. After a full process termination and relaunch, the app stayed signed out, manually verifying that the saved Keychain session was removed.
- Empty-Floor pull-to-refresh initially could not start, then cancelled its own request. The Floor was changed to a real scroll surface with an explicit offline state and Retry action, and the pull request was detached from SwiftUI's gesture task. The rebuilt iPhone app now refreshes online without error, shows a clear offline message, retains the session, recovers after connectivity returns and surfaces the newly processed test track.
- Locking the iPhone initially stopped audio and showed no Now Playing controls. The native player now activates the playback audio session, declares the iOS audio background mode, publishes title/artist/duration/playback state and handles lock-screen play, pause and toggle commands. On the physical iPhone 13, audio continued while locked, lock-screen pause/resume worked, reopening preserved playback state and in-app pause still worked.
- Siri initially paused the audio without updating the in-app Pause button or resuming afterward. The player now observes audio-session interruption begin/end events, publishes the paused state and resumes only when iOS supplies `shouldResume`. The owner repeated the Siri test on the iPhone 13 and confirmed correct pause, UI state and permitted resume behavior.
- The first Floor layout left most of a tall card empty and made Play / Not for me look like plain text. The rebuilt compact card adds native action surfaces and icons, constrains long titles and reduces Sign out to the toolbar. The owner confirmed on the iPhone that it feels more native. The symbol-only Sign out treatment is workable for this slice; an explicit label or account menu remains pre-beta polish.
- The first accessibility pass replaces the ambiguous symbol-only control with labelled Sign out, gives every action a 48-point minimum target and VoiceOver hint, lets the track title and metadata follow Dynamic Type without shrinking, and stacks the two decision actions when large text no longer fits side by side. The simulator build passes; physical-device Dynamic Type and VoiceOver checks remain open.
- The Swift package contract suite in `mobile/native-ios/FloorTestNativeTests` passes 5 of 5 tests: login request and token decoding, authenticated queue decoding, expired-access handling, safe server error display and the authenticated listened heartbeat contract.
- The new native listened route uses the same `recordListen` server clock, session binding, threshold, one-time signal and rate limits as the website. TypeScript passes with zero errors and the signed iPhone build compiles. Physical-device receipt evidence waits for the backend route to be released; do not call it verified from the phone yet.
- The listened route is now released to production and the live service is healthy; an unauthenticated check gets the intended sign-in-required response. The Floor now has a native non-seeking progress bar with elapsed and total time, compiled, signed, installed and launched on the iPhone 13. Exactly-one receipt/email evidence still waits on the owner's timed playback.
- First live receipt attempt failed: the owner played the test track for 44 seconds, but the sender receipt remained Delivered and production showed only two check-ins. The sleeping heartbeat task was replaced with beats driven by AVPlayer's advancing playback clock, which already powers the visible timer. The fix compiles, is signed, installed and launched; repeat receipt evidence is pending and the first attempt must not be recorded as a pass.
- The repeat playback exposed a backend permission regression: five production incidents reported `permission denied for table site_content`. `ownedTrack` had already verified the exact track and desk under person-scoped RLS, but the native route incorrectly kept `ft_person` active while `recordListen` generated the receipt email. Shared site copy and system outbox tables intentionally have no person policy, so the receipt remained Delivered.
- Production hotfix **Finish native Listened receipts** was merged on 21 November. It removes only the over-broad wrapper: ownership still runs through `ownedTrack` under RLS, while the already validated receipt service runs with its intended system access. No table permission was widened. A regression test requires this boundary.
- Hotfix evidence: focused tests 4/4; TypeScript; lint with zero errors and five unchanged warnings; permission audit across 86 tables; backend tests 1,094/1,094; production build; end-to-end 134 passed, one intentional skip and zero failures; dependency review, CodeQL, repository checks and Vercel preview all green. Production deployment is ready, health returns 200 and unauthenticated listened requests remain 401.
- After the hotfix, the owner played the test track again. Production showed no new runtime error and no repeat `site_content` permission failure. The owner later confirmed the sender's Listened receipt came through. This verifies the live playback-to-receipt path on the physical iPhone 13. A replay/no-duplicate check remains separate evidence unless explicitly completed.

This proves native compilation, signing, physical-device installation and the first signed-in Floor journey. It does not prove the recovery, accessibility, background/offline or App Store-readiness cases below.

## Do not claim yet

- Happy-path sign-in, two-step sign-in, restored session, sign-out persistence, queue, foreground/background playback, lock-screen controls, Siri interruption handling, decisions and offline refresh/recovery have been manually accepted; other failure/recovery states remain open
- No native Terms acceptance screen yet; `/api/v1` can correctly refuse the queue with `termsNeeded`
- No Turnstile/human-challenge recovery UI after repeated bad sign-in attempts
- Lock-screen metadata and play/pause commands are implemented and device-verified. The server-counted heartbeat is implemented, contract-tested, its permission hotfix is live, and the owner confirmed the live sender receipt changed to Listened after physical-device playback. Duplicate suppression on a second playback is still covered automatically but has not been manually re-proven in production.
- No offline Prepare, native Send/share extension migration, push, RevenueCat, collections, contacts or settings
- Core API contract tests exist; there is still no XCUITest target, Keychain/session-store test seam, accessibility evidence, phone-call/Bluetooth interruption evidence or TestFlight build
- No decision to replace the production bundle id or remove Capacitor

## Next slice, in order

1. Add API error metadata (`termsNeeded`, `needsCode`, `needsHuman`) and native Terms acceptance.
2. Extend the passing API contract tests with a Keychain/session-store seam, token rotation and exactly-one-refresh coverage; add SwiftUI/XCUITest smoke tests.
3. Repeat sign-in → Floor → play → Keep / Not for me against approved non-production data, then cover failure states without changing further live decisions.
4. The native playback-to-Listened receipt path is now live-device verified. If further receipt QA is scheduled, check only the remaining manual case: replay creates no duplicate event/email. Do not repeat the successful threshold test without a reason.
5. Only then start Prepare/offline and Send/share migration.

## Coordination rule

All agents and Claude work from this file and the living docs. Do not create another native project or overwrite the Capacitor target. Update this handoff with evidence and blockers after each slice.
