# Player: mini player and expanded player (FloorTest native iPhone)

Status: proposed by Jessy (designer), 7 Dec. Owner decisions 1-7 open (see end). Save in repo as docs/specs/player/mini-and-expanded.md.
Scope: portrait iPhone, night and day. Tokens from DESIGN.md "Booth" via Theme.swift. No new font, icon pack or third-party asset (SF Symbols only).

## Facts the spec rests on (Jessy's read of main)
- PlayerStore.swift: one shared AVPlayer store (trackID, playing, elapsed, duration, seek(to:), stop(), onFinish). No player UI today; only the Queue card (art tap = play, 44 pt scrubber, Adjustable) and row play buttons.
- PlayerStore gaps: no loading/failed state; track appears only after the audio URL returns; no previous/next (remote next/previous disabled); no changePlaybackPosition; Now Playing has no artwork; no route-change pause; finished() sets playing=false, elapsed=duration, then onFinish (used only by Prepare Play all).
- Play starts from QueueView.play, CollectionDetailView (row tap), PrepareSendView (row, Play all, shuffle). Floor never plays.
- MainTabView: system SwiftUI TabView (5 tabs, Send conditional), toolbar boothPanel, selected tint cueLimeText; one PlayerStore via environmentObject. Floating look on iOS 26 is the system's. Deployment target iOS 16.0.
- Insets: QueueView bottom safeAreaInset (Keep/Not for me bar); PrepareSendView bottom insets at lines 50, 629, 743. Board #279 (tab bar covers lower Prepare rows) likely same root cause.
- Web "BottomPair" mini player (DESIGN.md 245, docs/04-design.md 52): patterns taken only.

## 1. Purpose
Hear a track on any tab, control it without going back to where it started, and only for Queue tracks decide (Keep / Not for me) from the full player. Feel like Apple Music / Spotify (patterns only): bar above the tab bar, tap or swipe up to open, swipe down to close, draggable scrubber, lock-screen controls that match the app.

## 2. Out of scope
Offline, BPM/key, timestamped comments, Up next list, AirPlay picker, shuffle/repeat buttons (Prepare keeps its own), opening a track page from the title, Queue-deck previous/next, share, landscape two-column, iPad beyond "centred column max 440 pt", web player.

## 3. Colour rule
No green except links and the selected tab. Dark main button white (primary EFEFEF); light main black (0D0D0D), grey secondary (buttonGrey). Red (danger) and amber (warn) stay. Progress line, scrubber fill and active icons use bone, never cueLimeText.

## 4. State model (PlayerStore)
- status: idle, loading, playing, paused, ended, failed(kind: network | unavailable).
- Track metadata (title, artist, art path) set the moment play is requested (optimistic), status = loading.
- source: kind = queue | prepare(list) | collection(list) | single. Lists show Previous/Next; queue and single show back 10 / forward 10 (decision 5).
- hasPrevious / hasNext from source. Previous: elapsed > 3 s restarts; else previous track (first track: restart only).
- origin == queue is the only thing that shows decision buttons.

## 5. Mini player
### 5.1 Placement
- iOS 26+: system bottom accessory (tabViewBottomAccessory), shown only when a track is loaded and not hidden by 5.4. No own background/border/shadow. No tab-bar minimise-on-scroll.
- iOS 16-25: `safeAreaInset(edge: .bottom, spacing: 0)` on each tab root in MainTabView.content(); pushed pages inherit. No hard-coded tab bar height.
- Fallback bar: 56 pt, full width, boothPanel, 1 pt boothLine top hairline, no radius, no shadow.

### 5.2 Layout (320-430 pt)
Row, 12 pt side padding (16 pt in the iOS 26 capsule), 8 pt gaps:
1. Art 40x40, radius 8, 1 pt boothLine border. No art: boothRaised tile + music.note in faint (hidden from VoiceOver).
2. Text: title .subheadline semibold bone 1 line tail; artist .footnote mute 1 line tail.
3. Play/Pause: 44x44 hit, 22 pt symbol (play.fill / pause.fill), bone, no fill.
Progress line 2 pt, decorative: fallback bar along top edge (bone on boothLine, full width); iOS 26: 2 pt capsule 3 pt above bottom, inset 20 pt. Never interactive. Hidden from VoiceOver.
Whole row = one button (min 56) that opens expanded; play button is a separate control.

### 5.3 States (exact copy)
- Loading: 20 pt ProgressView ring (bone) in place of glyph, VoiceOver "Loading".
- Playing: pause.fill. Paused: play.fill.
- Ended: arrow.counterclockwise, "Replay", progress full.
- Failed: artist line "Couldn't play" in danger; button arrow.clockwise "Try again". Unavailable: line "Not available", button hidden, row still opens expanded (which offers "Close").
- Nothing loaded: no bar, no space.
- Appear: slide up 220 ms ease-out (fallback) or system animation (iOS 26). Reduce Motion: fade 150 ms.

### 5.4 Hide rules
- Hidden while the keyboard shows.
- Queue tab: hidden when the loaded track is the top card (decision 6A). Shows for Prepare/collection tracks.
- Hidden while expanded is open.
- Send tab: visible; pinned CTA sits above it.

### 5.5 Gestures
- Tap row: open. Swipe up on row (DragGesture, minDistance 12, vertical dominant, up >= 24 pt): open. Row only, never the play button, never over scroll content.
- No swipe-dismiss or sideways swipe on the mini.

### 5.6 Content insets per tab
Rule: no scroll content uses ignoresSafeArea(.bottom); each scroll root keeps 16 pt own bottom padding.
| Tab | Do | Check |
|---|---|---|
| Floor | nothing | last row visible above mini |
| Collections + detail | nothing | last row visible; detail inherits |
| Queue | pinned bar already safeAreaInset; mini hidden for top card. If a Prepare track plays: bottom-up tab bar, mini, pinned bar | card and bar not covered at 375x667 |
| Prepare | remove any ignoresSafeArea(.bottom), keep 16 pt (likely fixes #279). NoticeBar stays above mini | last crate row visible |
| Send | pinned CTA (lines 629, 743) above mini; mini hides on keyboard | CTA and field not covered |
| Search, Settings, pushed | inherit | last row visible |
Acceptance: at 375x667, largest Dynamic Type the app uses, every tab's last row scrolls fully clear of mini and tab bar.

### 5.7 Accessibility (mini)
- Container label "Now playing", children contained; read after page content, before tab bar.
- Row button: label "<Title>, <Artist>", value Playing/Paused/Loading/Ended, hint "Opens the player", custom action "Open player".
- Play button: Pause / Play / Replay / Try again.
- Dynamic Type capped at accessibility2. From accessibility1 the artist line hides on screen (kept in VoiceOver label), bar grows up to 72 pt. Art stays 40, play 44.
- Contrast AA: bone on boothPanel 15:1 / 16:1; mute >= 7:1; danger ~6:1 night, ~5:1 day.

## 6. Expanded player
### 6.1 Presentation
Custom full-screen overlay above the whole TabView incl. tab bar (decision 1A). TabView hidden from VoiceOver while open; overlay isModal.
- Open: slide up, spring (response 0.38, damping 0.9); top corners radius 22 only while moving.
- Close: reverse, interactive 1:1 with the finger.
- Reduce Motion: no translate/scale; 150 ms crossfade; drag still moves 1:1, release fades out; no art breathing.
- Background boothBlack, flat. No artwork colour, no gradient.
- Closes itself if playback stops from outside (sign-out). No pull to refresh here.

### 6.2 Layout (portrait), 24 pt side margins
1. Header 56 pt below top safe area: grabber 36x5 boothField (decorative); close at leading, chevron.down 22 pt, 44x44, bone; centred eyebrow "Now playing" (mute, 11 pt bold spaced caps).
2. 16 pt, art: square, radius 12, 1 pt boothLine, no shadow.
3. 24 pt, title .title2 bold bone up to 2 lines (3 at a11y); 8 pt; artist .body mute 1 line (2 at a11y). Left aligned.
4. 16 pt, scrubber (44 pt hit) + times row (6.4).
5. 16 pt, transport 72 pt (6.5).
6. Queue origin only: 24 pt, decision row 48 pt (6.6).
7. 16 pt above bottom safe area. Only background reaches edges.
Art side = min(width - 48, 440, available height - fixed stack), never below 120. Fixed stack ~368 pt without decisions, ~432 with.
| Size | Safe top/bottom | Art no decisions | Art with decisions |
|---|---|---|---|
| 320x568 | 20/0 | 180 | 120 (lower block scrolls if needed) |
| 375x667 | 20/0 | 279 | 215 |
| 393x852 | 59/34 | 345 | 327 |
| 430x932 | 59/34 | 382 | 382 |
If it still doesn't fit (min art or a11y type), everything below the header scrolls; header pinned.

### 6.3 Art, title, artist
- Art via existing bearer loader (APIClient.artURL, never AsyncImage) at side x scale; mini asks ?size=thumb (192 px WebP). Cache by track id. Missing/failed: boothRaised + music.note 46 pt faint, decorative. Loading shows same tile, no spinner, no layout shift.
- Paused: art 0.92 scale; playing 1.0, 0.3 s ease. Reduce Motion: none.
- Long titles wrap, never shrink.

### 6.4 Scrubber and times
- Extract QueueCard's QueueScrubber (Adjustable) into a shared view.
- Track 4 pt, boothField unfilled, bone fill. Thumb 12 pt bone, 20 pt while dragging (instant under Reduce Motion). Hit full width x 44 pt. 24 pt side inset (clear of edge gestures).
- Live readout while dragging, seek on release. Forward seek restarts the listen clock (skipped audio never earns Listened).
- Times: elapsed leading ("1:26"), remaining trailing ("-2:22"), Font.readout(.footnote), mute. Unknown duration: "-:--", scrubber progress-only. A11y sizes: two stacked lines (ViewThatFits). Hidden from VoiceOver.
- Buffering > 8 s: "Still loading. Check your connection." (footnote, mute) under times, announced once.

### 6.5 Transport
Icon buttons, 44 pt min hit, 16 pt spacing, centred, icons @ScaledMetric up to 1.3x.
- Lists: Previous (backward.fill 28 pt in 56 frame), Play/Pause, Next (forward.fill). Ends disabled (35%, "dimmed", hints "No earlier track" / "No later track"); Previous on first track restarts.
- Queue/single (decision 5A): gobackward.10, Play/Pause, goforward.10, clamped; forward skip restarts listen clock.
- Play/Pause: 72 pt circle, primary fill, onPrimary glyph 30 pt, pressed 0.75 opacity. Fits 320: 56+16+72+16+56 = 216 within 272.
- Loading ring; Ended arrow.counterclockwise "Replay"; Failed arrow.clockwise "Try again".

### 6.6 Decision buttons (origin == queue only)
- "Not for me" then "Keep", FloorButtonStyle (48 pt, radius 8). Keep primary; Not for me secondary (buttonGrey day, card fill + line night). 12 pt gap, equal width.
- A11y sizes: stacked, Keep on top.
- Disabled (35%) when failed/unavailable; enabled when paused or ended.
- Action = the Queue's own decision handler (extract from QueueView, shared): records with existing Undo hold, stops player, closes overlay, switches to Queue tab, shows next card (decision 3A). Use Queue's existing toast/Undo copy; no new strings.
- Hints: Not for me "Removes this track from the Queue"; Keep "Keeps this track and returns to the Queue".
- No swipe decisions here. None for Prepare/collection/single; none on lock screen or mini.

### 6.7 Gestures: dismiss vs scrub vs scroll
- Dismiss drag only on header, art and title block; vertical dominance, starts after 12 pt; commit at > 120 pt or predicted end > 300 pt; else spring back (Reduce Motion: snap).
- Scrubber, transport, decision row never start a dismiss.
- Scrubber: highPriorityGesture, minDistance 0, x only, keeps scrubbing if finger drifts; a flag also disables dismiss while scrubbing.
- Always available: Close button (44 pt) and VoiceOver escape (accessibilityAction(.escape)).

### 6.8 States
- Loading: title, artist, art at once; play ring; scrubber progress-only at 0:00.
- Ended: scrubber full, "-0:00", Replay; decisions stay enabled.
- Failed network: inline "Couldn't play this track." (danger, 17 pt) + "Check your connection and try again." (mute); "Try again" (secondary, 48 pt) re-fetches the audio URL and resumes at elapsed; VoiceOver announces.
- Failed unavailable: "This track isn't available any more." + "Close"; transport and decisions disabled.
- Interruption: paused shown, resume only when iOS says shouldResume. Route lost: pause; app and lock screen both paused.

## 7. Track end
- Always: status ended, elapsed = duration, listen reporting stops, Now Playing rate 0. Never a verdict; the server alone earns Listened.
- Lists continue to next (decision 4A); last track: ended, mini stays, Next disabled.
- Queue and single: ended + Replay, no autoplay.
- Mini stays until playback stops (sign-out, or a decision on the loaded Queue track).

## 8. Lock screen and Control Center
- Title and artist exactly as in-app. Artwork: track art, else the Crest on boothBlack. No sender, collection, decision state, no like/dislike.
- Commands mirror the app: play/pause/toggle; next/previous only for lists with a neighbour; skipBackward/skipForward 10 s for queue/single; changePlaybackPosition calls the same seek(to:) with the same listen-clock rule.
- Update Now Playing on track change, play/pause, seek, end, duration first known, artwork loaded. Not every tick.
- Loading/failed: rate 0, title shown. Stopped: clear Now Playing, disable all commands.
- Acceptance: lock-screen pause updates the in-app button within 1 s, and the reverse.

## 9. Dynamic Type
- Mini: 5.7. Expanded: title 3 / artist 2 lines at a11y; from accessibility1 art capped 200 pt, below-header scrolls, decisions stack, times stack; transport one row (icons max 1.3x). At 320 + accessibility5 nothing clipped or overlapping. Test accessibility1/3/5 at 320, 375, 430.

## 10. VoiceOver order (expanded)
1. "Close player". 2. (art, grabber hidden). 3. "<Title>, <Artist>" header trait. 4. Scrubber "Playback position", value "1 minute 26 seconds of 3 minutes 48 seconds" (or "Duration unknown"), adjustable 10 s, hint "Shows progress only" when it can't seek. 5. Previous / "Back 10 seconds". 6. Pause/Play/Replay/Try again/Loading. 7. Next / "Forward 10 seconds". 8. Queue only: "Not for me", "Keep". 9. Errors announced. Focus to Close on open; back to the mini row on close.

## 11. Summary checks
Reduce Motion as above; every control >= 44x44, mini row >= 56; expanded ends 16 pt above home bar, header below Dynamic Island; nothing hover-dependent; Escape closes on a hardware keyboard.

## 12. Testing (look-only on prod builds, board #276)
- On prod builds nobody taps, drags or swipes a decision control, row or card (incl. Keep/Not for me in expanded, and tapping a row to start a track).
- PR A adds a DEBUG-only launch argument (e.g. -FTPlayerFixture) seeding PlayerStore with a no-network fixture track, origin set by a second argument; compiled out of Release. On the fixture: play, close, scrubber, Previous/Next taps OK; decision buttons rendered, never tapped.
- SwiftUI previews at 320x568, 375x667, 393x852, 430x932, night and day, default and accessibility3, origin queue and prepare.
- Unit tests: source stepping, previous-restarts-after-3 s, end behaviour per source, enabled remote commands, decision handler holds Undo, dismiss thresholds, art-size rule.

## 13. Done per PR
- PR A (player model, no UI): status, source, previous/next/skip, optimistic metadata, retry re-fetching the 5-min audio URL and resuming, route-change pause, Now Playing fixes (artwork, duration, rate 0 at end, changePlaybackPosition, commands only when real), track-end rules, pure logic in a testable enum, DEBUG fixture. Done: lock screen and app agree; failed + retry work with an expired link; tests pass.
- PR B (mini player): iOS 26 accessory + iOS 16-25 inset bar, shared thumb art loader, per-tab insets (incl. #279 pattern), hide rules, states, VoiceOver, previews. Done: visible and uncovered on all tabs at 375x667, both themes; keyboard hides it.
- PR C (expanded player): overlay, gestures, shared scrubber, shared decision handler, Reduce Motion, a11y layout, previews. Done: all 6.2 sizes in both themes; dismiss, scrub, close work by finger, VoiceOver and Reduce Motion; decisions only for Queue origin.

## Owner decisions (recommendation first)
1. Expanded opens as: A custom full-screen overlay (recommended) / B system sheet.
2. Mini on iOS 26 vs older: A system bottom accessory on iOS 26 + inset bar on 16-25 (recommended; needs iOS 26 SDK) / B one hand-built bar everywhere.
3. After Keep / Not for me in expanded: A close, go to Queue tab, next card with Undo, no autoplay (recommended) / B stay open on next track, paused / C close, stay on current tab.
4. Auto-advance at track end: A lists continue, Queue never (recommended) / B never / C everywhere.
5. Controls for Queue/single: A back 10 / play / forward 10 (recommended) / B wait for the Queue proposal.
6. Queue tab when the playing track is the top card: A hide mini (recommended) / B always show.
7. Landscape/iPad: A portrait first, landscape not broken (centred, max 440) (recommended) / B two-column now.

Gap check: the gap 1-7 list (Desk #171) is not in the repo. This spec assumes gaps 1-7 = mini, expanded, previous/next, seek and time, lock-screen consistency, track end, loading and error states. Confirm against #171.
