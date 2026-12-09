# Floor workflow improvement handoff

**Status:** owner-reviewed product direction; not yet approval to implement or ship  
**Owner discussion:** 30 November–3 December 2026  
**Scope:** the receiver journey from opening FloorTest to finishing a listening session  

The current cross-agent summary is [PROJECT_HANDOFF.md](PROJECT_HANDOFF.md). The update below supersedes earlier suggestions in this file where they conflict.

**Reconciled 3 Dec 2026:** on 29 Nov the owner put native first ("don't touch the web"), so the laptop/desktop playlist below waits for his word, or for a native Mac app. The native Floor is now the catch-up list (#873; [product/receiver.md](product/receiver.md)). What the native Queue does today, and the gap to this proposal, is in [PROJECT_HANDOFF.md](PROJECT_HANDOFF.md).

## Owner update: decision playlist and decision card

Queue is a **decision space for music**, not a passive streaming destination.

- **Phone:** one current decision card with swipe right for Keep and swipe left for Not for me, visible button alternatives, a draggable progress bar, explicit Previous / Play-Pause / Next controls, and a visible Up next playlist underneath. Tapping a row or using Previous/Next navigates without deciding. An undecided track remains waiting; no permanent Later status is created.
- **Laptop/desktop:** a playlist/record-box table with the current row highlighted and a fixed player/detail panel. The panel contains the sender note, Reply, Not for me and Keep. Row selection and Previous/Next navigate without deciding.
- **After Keep:** offer Download and Undo in the confirmation. Download is not a third verdict and does not appear as an equal action before Keep. Prepare remains the batch organisation/export stage unless the owner later confirms a navigation merge.
- **End of a pass:** say how many tracks remain undecided and offer Review undecided or Finish for now.
- The latest phone concept removes the bottom app navigation during focused review. Current code has a bottom tab bar; confirm whether to hide it only inside the review session before implementation.

## Product decision

Keep **Floor** as the default landing screen. It answers one question: **What needs my attention?**

Keep **Review Queue** as the focused listening screen. It answers another question: **What do I think of this track?**

Do not turn Floor into a second copy of Review Queue. Floor should lead into the work quickly, show progress and give the receiver a useful ending when the work is done.

The target rhythm is:

> Open FloorTest → see what is waiting → continue listening → Keep, Not for me, or continue without deciding → next track → finish the session → return to Floor

## Target flow

### 1. Open FloorTest

- If a required step blocks the desk, show that first: accept changed Terms, restore access, or resolve a security requirement.
- If the receiver was playing a track, offer **Continue listening** with the title and elapsed time.
- Otherwise, Floor opens normally with the waiting count, age of the oldest track and the clearest next action.
- A notification or private deep link may open its relevant track directly instead of forcing a visit through Floor.

### 2. Start or resume a review session

Floor's main action changes with the real state:

- Tracks waiting: **Review what's waiting**.
- An unfinished session: **Continue listening**.
- Nothing waiting: **Share your link**.

The action opens Review Queue on the correct track. The receiver should not have to find their place again.

### 3. Listen to one track

Review Queue keeps one track and one decision in focus. Show only information useful for the decision:

- artwork, track title and sender or artist;
- genre, BPM and the sender's short note when supplied;
- play or pause, elapsed time and total time;
- position in the waiting queue, such as **3 of 12**;
- **Keep** and **Not for me** as the two primary decisions.

Playback starts only when the receiver asks. Preload the next authorised track so the transition feels immediate, but do not start it before a decision unless the receiver has chosen an autoplay setting later.

The server remains the authority for the sender-visible **Listened** signal. The interface must not suggest that opening a track means it was listened to.

### 4. Decide or continue without a verdict

- **Keep** is final for this review pass and moves the track towards Prepare.
- **Not for me** is final and stays private from the sender.
- Previous, Next, tapping another row or leaving the screen without deciding keeps the track waiting. Navigation must never imply Keep or Not for me and must not tell the sender anything.
- Do not add a permanent Later status for this. At the end of a pass, offer Review undecided or Finish for now.

After Keep or Not for me:

- save once;
- move immediately to the next waiting track;
- show an inline **Undo** for a short, accessible period;
- if saving fails, restore the previous track and explain that the decision was not saved.

No confirmation modal is needed for an ordinary decision.

### 5. Move through the queue

- Preserve first-come, first-heard order unless the existing product rule explicitly provides another filtered view.
- Never show a track already decided by this receiver as waiting.
- Hide tracks that are still processing, held for a safety check, deleted, or unavailable.
- Preload only tracks the current person is authorised to access.
- Remember the current track, playback position and queue context across an app restart when it is safe to do so.
- Keep the persistent player available when the receiver moves to another permitted screen. Background and lock-screen playback must remain consistent with the in-app state.

### 6. Finish the session

When no waiting tracks remain, do not leave an empty player shell. Show a calm completion state:

- **Floor clear**;
- how many tracks were reviewed in this session;
- how many were kept;
- **Open kept tracks** when there are any;
- **Back to Floor**;
- **Share your link** as the quieter growth action.

Returning to Floor should show the updated waiting and kept counts without a manual refresh.

## Floor landing states

| State | Floor should show | Main action |
| --- | --- | --- |
| First visit, no tracks ever | Link, short getting-started steps, no empty statistics | Share your link |
| Tracks waiting | Waiting count, oldest age, compact preview, session progress if any | Review what's waiting |
| Review interrupted | Current track and elapsed time above the usual Floor content | Continue listening |
| Nothing waiting | Floor clear, this week's useful summary, recent kept work | Share your link |
| Desk nearly full | Clear explanation and route to Prepare | Open Prepare |
| Loading or offline | Honest state; keep the last safe view where possible | Try again |

## Navigation recommendation

Keep **Floor** first in the phone menu and desktop sidebar and make it the normal signed-in landing route.

Keep **Queue** or **Review Queue** as its own destination because receivers may need to return directly to review work. Floor is the overview and launchpad; Review Queue is the workbench.

The owner has explored grouping Queue and Prepare under **Tracks**, but the later decision flow still uses Prepare as a distinct batch stage. Keep the routes and responsibilities separate until that navigation choice is explicitly settled.

Do not add a separate **Home** screen unless FloorTest later has several equally important daily workflows that Floor cannot represent without becoming crowded.

## Efficiency requirements

- First useful content should appear without waiting for non-essential summaries.
- One tap from Floor starts or resumes listening.
- Keep and Not for me remain in stable positions and meet the minimum tap target.
- The next track appears without a blank transition.
- Queue position and progress update immediately.
- A receiver can recover from offline, expired audio or a failed decision without losing their place.
- Keyboard shortcuts remain available on desktop when the person's shortcut setting is on.
- VoiceOver, Dynamic Type and Reduce Motion are part of acceptance, not later polish.

## Do not add in this pass

- recommendation ranking or algorithmic reordering;
- public ratings, scores or comments;
- sender-visible Keep or Not for me;
- bulk decisions inside the one-by-one review experience;
- folders, filters or analytics on the listening surface;
- autoplay by default;
- a new permanent decision status merely to support leaving a track for later.

## Implementation order

1. Prove the state model: waiting, current, decided, unavailable and complete.
2. Add reliable resume from Floor into the current Review Queue track.
3. Add queue position and the end-of-session summary.
4. Make Keep / Not for me advance optimistically with safe rollback and Undo.
5. Preload the next authorised track and remove blank transitions.
6. Keep player state aligned across the app, background audio and lock screen.
7. Run the accessibility walkthrough and real-device checks after the flow is assembled.

## Acceptance evidence

Record all of the following before marking this complete:

- new desk with no tracks;
- one waiting track;
- several waiting tracks in the correct order;
- app closed and reopened during playback;
- Keep, Not for me and Undo;
- decision request fails and restores safely;
- track becomes unavailable while open;
- offline then online recovery;
- final track reaches Floor clear and correct session totals;
- sender receipt records Listened only after server-validated playback;
- iPhone background playback, lock-screen controls and Siri interruption;
- VoiceOver, larger text, Reduce Motion and desktop keyboard navigation.

## Open product decisions

1. Should the focused phone Queue hide the app's bottom tab bar and restore it on exit?
2. Should Review Queue autoplay the next track after a decision, or only load it ready to play?
3. How long should Undo remain available?
4. Should Queue and Prepare stay separate in navigation, or later sit under one Tracks destination while keeping separate Waiting and Kept workflows?
5. Should the session summary count only decisions made since entering Review Queue, or the receiver's whole day?

No code, database, production setting or live data change is authorised by this handoff. Follow
[working.md](working.md): design and function changes are tried on `mobile-next`; a production fix is built from
`main`, then merged into `mobile-next`; `mobile-next` is never opened as a PR into `main`. The native app currently has
no non-production API target, so Preview cannot validate its interactive decisions. Until N2 in
[06-plan.md](06-plan.md) is complete, agents may compile and render locally but must not tap, swipe or drag controls
that change live data. Owner-led testing uses a designated test account and is recorded honestly. Nothing ships to
`main` without the owner's explicit approval in the Desk.
