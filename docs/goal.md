# FloorTest goal

Approved by the owner ("goal ok", 11 Nov 2026); the iPhone app added on his "goal ok" of 20 Nov 2026, narrowed to a native prototype first on his "goal ok" of 26 Nov 2026, and native onboarding added on his "goal ok"
the same day. Under it, small changes that serve this goal can go live without
asking (`lane:auto`, see "Standing approval" in the owner's rules); anything outside it, or anything the owner would
notice, still waits for "ship it". A new goal or a change of direction needs a fresh yes.

## What done looks like
FloorTest opens to the public: the Coming soon password is gone, anyone can sign up, and the hard launch gate in
[06-plan.md](06-plan.md) ("Before public launch") is met. On the way:
- The five-person pre-beta run (B0) is recorded and passed, then the invite-only beta runs.
- A DJ shares one link, gets a first track within 48 hours, and clears the queue: the north star, tracks decided within
  7 days of arriving, is shown in ops and moving up.
- Senders get an honest receipt (Delivered, Listened, Downloaded, Replied, Played out) and nothing more.
- Every person sees only their own desk's data (per-person database rules, B8), backups restore in a recorded drill,
  and uploads never reach a desk unscanned.

A working native iPhone app (SwiftUI, `mobile/native-ios/`) on the owner's phone, as an internal test build, not in
the store. It covers the core journeys: sign-in, The Floor, playback with the lock screen, Keep and Not for me, receipts
and the Terms screen, and, after sign-in, a welcome story, the desk link ready to share and Getting started.
Sign-up inside the app and Delete account come later, on their own yes after Safety's design review. The App Store, in-app purchases, push and the store listing come after the owner says the
prototype works. The Capacitor wrapper (`mobile/`) stays as the backup.

## In scope
Work on the [Road to public launch](06-plan.md) list, in its order:
- Finishing and fixing the web product: sending, receipts, the Queue and Floor, collections, Prepare and downloads,
  contacts and replies, team desks, ops.
- Bugs, copy in the brand voice ([brand-voice.md](brand-voice.md)), docs, tests, speed on cheap phones and slow
  connections, every device and both themes.
- Data safety and security work: B8, the slow-query pass, the version check on content and plans, two-step sign-in for
  owners, admins and ops, security emails and alerts, Safety's follow-ups.
- Proving it holds: restore drills, the load test, a second virus scanner, monitoring.
- Paddle checkout once the owner has the account.
- The native iPhone prototype (`mobile/native-ios/`) and the server pieces its core journeys need. Its own sign-in and
  session handling widen access, so they stay the owner's call with a Safety review, never `lane:auto`.

## Out of scope for this goal
- The Android app (until the iPhone app is live), stems as a paid feature, label add-ons, audio previews, collection sharing switch-on
  (after the lawyer), US marketing.
- New features or screens nobody has asked for.
- Until the owner says the native prototype works: App Store submission and the store listing, in-app purchases
  (RevenueCat, StoreKit), push, and the App Store review items in [app-store-review.md](app-store-review.md). Work
  already started on these is paused as-is.
- The glass redesign and Floor options A/B (#407, #408, #419, #434): parked until the owner gives design direction.

## Always the owner's, whatever the goal
Legal wording, secrets and sign-ins, deletions, payments and spend, any widening of access (sign-in, roles, sharing,
the site password), migrations that drop or rewrite data, production and dashboard settings, new packages, App Store
Connect, RevenueCat and signing (bundle IDs, products and prices, keys, submitting to App Review), and launch day itself
(removing the password, opening sign-up).
