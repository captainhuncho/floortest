# 03 · App flow

What happens when someone clicks, and which page comes next. Change a route or redirect → update this file in the same commit.

## Visitor (site gated until launch)
```
floortest.app ──(no gate pass)──► /coming-soon ──password──► the page they wanted
                                     ├─ Join the waitlist ──► same glass panel (desktop) or a full screen (phones): email, name, role, link wanted ──► waitlist (Ops → Waitlist)
Ops → Waitlist → Invite ──► "Your place in the FloorTest beta" (Site content: Waitlist invite): says someone, probably them, listed the address, and carries a "no thanks" link
  /waitlist/no-thanks?t=… ──open──► asks first (a GET changes nothing) ──Take me off──► waitlist entry removed, unused invite revoked, address kept off the waitlist; same answer for every link (board #176)
                                     └─ Log in (top right) ──► /login (open while locked)
beta invite email ──► /signup?invite=CODE ──► /invite/CODE ──live personal invite──► gate pass + /signup (invite shown)
                                                          └─ wrong, used, revoked, shared code, or 20 tries in 10 min ──► /coming-soon
Before launch the gate shows only "Coming soon" for the rest of the site (home, pricing, sign-up and the desk). Open without
the password since 10 Nov (owner): receiving links (floortest.app/<link name>; any one-part path shaped like a link name
that isn't one of the site's own pages, `receivingLinkPath` in `src/proxy.ts`), so anyone with a link can send, plus
receipts (`/receipt/…`) and sender history (`/sent`, `/sent/…`), the cover and QR images of a link, and the legal
pages and Contact (`/terms`, `/privacy`, `/cookies`, `/contact`, `/privacy-choices`, `/content-rules`,
`/takedown`, `/law-enforcement`, `/security`) so a sender can read what they agree to and report a link (wording unchanged). A personal
invite stops opening it once its email has an account (owner, 29 Oct); team invites open it the same way via /join.
The invite's pass lasts one day (signing up or in gives the usual 30), and only codes made since 29 Oct (FLOOR- plus 10
characters) open it: an older invite still signs up with the password, or Ops resends it. Every Resend swaps in a new
code (FLOOR- plus 20 since 11 Nov), since only a code's hash is stored; Ops shows codes by their last 4 characters. A new
shared code shows in full on the Invites page, with Copy, until Ops presses Done or leaves the page; it is never kept in
a cookie and can't be shown again. A typed shared code needs 8+ characters.
Newsletter: signing up again before confirming sends a new confirm link and ends the old one (only the token's hash is
stored, so the old link can't be sent again).
On /signup a wrong invite code counts: 5 an hour per email, 20 an hour per connection, then "Too many tries".
```

## Receiver: sign-up
```
/signup ─┬─ one question per screen (owner, 31 Oct; ?step= in the URL, so the phone's Back works):
         │   1 welcome story (owner, 17 Nov): six chapters (a seventh while switch send_music is on), Next / Skip to the end,
         │     then the end card: Claim your link → / I already have one (text link) ─► /login (no invite: Join the waitlist →)
         │   2 first name, surname ─► 3 username (live check, checkHandle) ─► 4 account type (tap rows)
         │   5 email (locked to the invite's), password, 18+/Terms, optional emails ─► Create my link
         │   (answers kept in memory and sessionStorage, never the password; one post of the same signup action;
         │    a server answer reopens the step with the wrong field, the "couldn't create" answer stays on 5)
         │     ├─ ok ──► /signup/ready: 6 check your email (the link; carry on) ─► 7 add a photo (POST /api/cover,
         │     │         or Skip) ─► 8 your link is ready (Copy / Share) ─► /dashboard/floor?welcome=1
         │     │         (6 is skipped when the invite already proved the email; a share link's landing still wins)
         │     └─ email already used ──► neutral error; owner gets a quiet email
         └─ Sign up with Google ──► Google ──► /api/auth/google/callback
                 ├─ no account ──► /signup/google (details, Terms)* ──► Floor
                 └─ account exists ──► sign-in path below
* while switch open_signup is off, only a personal Ops invite opens an account: the sign-up link in the invite email, with the email it went to (no code to type; the link carries it, and it confirms the email). Without the link, or with another email, sign-up says it's invite-only. Google sign-up with that email needs no link (Google proved the email); "No invite? Join the waitlist" ──► /#waitlist
```
A new desk has no collection (owner, 15 Oct), and its link is open anyway: tracks sent to it land straight in the Review Queue, unsorted (`tracks.collection_id` empty; intake only refuses a paused link, a closed or full collection, or a full desk). The Floor's Your link says "Sends tracks to your Review Queue", and Account's routing menu shows "Review Queue (no collection)". Making a collection ("Send new tracks here now", on by default) points the link at it; from then on a closed collection stops uploads as before.

Getting started (Desk, 13 Nov): on the Floor, the account owner on their own desk sees five steps read from one query (`gettingStarted` in `src/lib/getting-started.ts`). Copying or sharing the link anywhere (the Floor's link row, Account's link card, a callout card, the caption) calls `markLinkShared`, which sets `users.link_shared_at` once. Hide this runs `dismissOnboarding`. The card is gone when hidden, when all five are done, or 30 days after sign-up; while it loads, a skeleton of its shape shows.
## Receiver: sign-in
```
/login ─┬─ email + password ──► (two-factor on?) /login/verify (code, recovery code, or "Use a passkey instead") ──► Floor
        │     after 3 wrong tries (15 min, per account or connection): Cloudflare human check appears and is required
        │     20 wrong from one connection, or 10 for one email from one connection (15 min) ──► "Too many attempts"
        ├─ Sign in with a passkey ──► the device asks for face, fingerprint or PIN ──► Floor (no code step: the passkey is both)
        ├─ Email me a sign-in code ──► /login/code ──► /login/code/enter ──► Floor
        ├─ Forgot your password? ──► /forgot ──► "If that address has an account…" ──► email ──► /reset/<token> ──► Floor
        └─ Continue with Google ──► Google ──► callback
              ├─ Google account pinned to an account ──► (two-factor?) ──► Floor
              ├─ same email, not yet pinned ──► /login/google (FloorTest password) ──► pinned ──► Floor
              ├─ unconfirmed account / different Google account / not Gmail-Workspace ──► /login?google=<reason>
              └─ no account ──► /signup/google
A collection shared with your account (/c/a.<n>) remembers itself and is where sign-in lands.
Passkeys: Settings → Security → Add a passkey ──► password (+ two-step code if on) ──► the browser saves it ──► email "A passkey was added". Remove… ──► "First, confirm it's you" (password + two-step code if on) ──► Remove ──► email. Website only; hidden in the apps.
Settings → Security, "confirm it's you" form (opens under the button; Cancel closes it; a wrong password or code shows there):
   Remove a passkey · Sign out other devices (also ends ops sessions) · turn Sign-in alerts off ──► password (+ two-step code if on) ──► done
   Turning alerts on needs nothing. Turning two-step on, adding a passkey or changing the email waits for a confirmed email.
The ticket between the password (or email code, reset link, Google) and /login/verify is one-time and lasts 5 minutes; after it, sign in again.
```

## Receiver: daily loop
```
Any dashboard page while a notice is live (show from ≤ now < hide after, not ended; the soonest if several; never in admin View as):
   thin strip under the top bar, role="status": "<title> Sun 15 Nov, 02:00–02:20. <detail> More" in the person's own time zone
   ─► × (44 px) closes it at once ─► saved for the person (notice_dismissals, their own row) ─► never rendered for them again, any device
Floor (Waiting crate ─► Review; Kept crate ─► Play all or Open the kept list; Your week ─► Analytics) ─► Queue (the open track as one hero card: tap or click it to play or pause, drag it right to Keep or left for Not for me; ··· or the arrow keys for the next one) ─► play ─► Keep (K) ──► Prepare ─► Download crate ─► sheet: name folder, pick Tracks + playlist / Rekordbox XML / Files only ─► Download N tracks ─► ZIP
                              ├─ Not for me (X)    └─ Files only · Start a new batch (confirm) · Played it out (any day)
                              └─ Reply (R) ──► sender email
Review panel: hero card (title · artist and collection · BPM, key, length; plays in the mini and full players, 1–4 jump) ─► hint or Undo message ─► Not for me · Keep ─► next track ─► info line · tags (sets / release / AI / duplicate / deleting soon) · note ─► Reply in ···
   While a track is open, the next and previous tracks load in full in the background (DecisionRail), so moving to them shows their details at once; a decision refreshes them. Keep / Not for me move to the next track's page first and save after, so the save's answer carries that page (one trip to the server, not two); the decided track stays out of the list until the save answers
   Details (closed, remembered) ─► format & size · dates · Download · Move · Delete (confirm) · sender email, links, stats, note, last 3 events · Full history →
Review List (from 768px): click a row ─► it plays and takes the head (cover, Keep, Not for me, Reply, Download, More); Keep / Not for me ─► saved, next track takes the head; More ─► pop-up with everything the sender added.
Desktop, opened List row ─► "Open full review" ─► that track in the Queue (`full=1`) ─► "Back to the List" ─► its row in the List.
Desktop (from 1024px): any Queue address ─► the List (the Queue is parked there, owner 25 Nov); a link to one track ─► its row, open and scrolled to. Phones and tablets: Queue and List, with the switch.
Queue (List) ─► Select ─► tick tracks / Select all ─► bar: Keep · Not for me · Needs review · Move to… · Download · Delete ─► confirm ─► done (toast)
   Esc or Done leaves select mode; in select mode a tap on a row ticks it (never plays or opens it)
Floor ─► Collections (two tabs, Callouts / Projects, in `?tab=`; `/dashboard/projects` and old `?kind=callouts` links land on the right tab; option 66, owner 20 Nov) ─► + Add (phones: floating lime pill above the player; from 768px: in the tab header) ─► Callouts: Callout (name sheet ─► Create callout) / Folder (name sheet ─► Create folder); Projects: Import (file picker) / Project (name sheet ─► Create project ─► the project's page) / Folder. Inside a folder: no Folder item, and what you make lands in that folder (Callout there: owner and A&R / Admin). Callout: owner, A&R / Admin, or a ticked Member; Project, Import and folders: owner and A&R / Admin. Right-click or Shift+F10 on empty space opens the same menu. / open a folder
   A callout's folder ─► shuffle · play ─► Review N new (the Queue, that callout) ─► tracks, numbered, with their status ─► link button (while it receives) · ··· (Send new tracks here · Edit collection · Download) ─► share links · details · delete
   A project's folder ─► shuffle · play ─► Add tracks (owner and A&R / Admins: choose WAV/MP3s, edit titles, rights tick, upload) ─► tracks, numbered ─► ··· (Rename · Delete project)
   Projects filter ─► bar: filter · "N of M tracks in Projects" · New folder · Upload audio (owner and A&R / Admins) ─► tiles ─► Not in a project (rows: tap plays · length · ···)
   Projects, nothing yet ─► one sentence ─► Upload audio (lime) · New folder (Members: the sentence only)
Nightly, only if Settings → Receiving → "When a callout closes" is on ─► a link on a collection past its close date ─► moves to the newest open collection ─► email to the receiver · bell: "Your link now goes to …" · activity: "Link moved on its own to"
Floor ─► Send (option 58 A) ─► Who's it for? (type a link name, or tap someone in Sent to before) ─► who it is (card, "Add tracks for <name>")
   ─► slim header (Change ─► back to the field) + the link page's form ─► upload ─► Sent to <name> ─► Open your receipt → /receipt/<token>
   Your latest sends (3) ─► a row → /receipt/<token> · All N ─► /dashboard/send?all=1 (grouped This week, then by month)
   /dashboard/send?to=<handle> ─► straight to the form once the lookup says yes · wrong name ─► reason under the field · paused ─► their note, no form
   /receipt/<token> and /sent/<link> show the sender's email masked (m•••@g•••.com); End this link now still works
   /receipt/<token> ─┬─ sent from this browser (ft_receipt) or signed in as the sending account ─► the whole receipt
                     └─ link only ─► status and dates, "The receiver …" ─► Show my details ─► "We sent a 6-digit code to m•••@g•••.com"
                          (same answer every time; 3 an hour per receipt, 5 per email, 20 per connection)
                          ─► 6-digit code (10 min, 5 tries) ─► the whole receipt; this browser remembers it 30 days
                          layout (17 Nov): status centred on top, then track and steps; the action (Show my details / Send another, Stop private sharing /
                          the read-only line) in a bar pinned at the bottom on phones, in the page from 640px; the code screen is short and centred
                          stems upload / Stop private sharing without proof ─► refused on the server, same answer as an unknown link
Avatar ─► Settings (/dashboard/settings; /dashboard/account redirects) ─► rows: Contacts, Analytics, Played out, Pause your link, Theme, Receiving, Team, Notifications, Sign-in and security, Switch desk, Plan (sheet), Help
   └─ ••• ─┬─ Sign out ─► "Sign out?" ─┬─ this phone/computer ─► /signed-out
           │                          └─ Sign out everywhere (own desk) ─► password (+ code with two-step) ─► every session ended ─► /signed-out
           └─ Delete account (own desk) ─► what goes ─► "Are you sure?" (type DELETE FLOORTEST, + code with two-step; no password) ─► deleteAccount ─► switched off, restorable by signing in for UNDO_DAYS (14)
iPhone app (native) top right ⚙ Settings ─► Sign out ─► "Are you sure?" ─┬─ Sign out ─► music stops, session ends on this iPhone ─► start screen
                                                                       └─ Cancel ─► stays signed in
Feedback (every desk page, phones too: the speech-bubble icon in the top bar) ─► Idea / Bug / Confusing / Love it · text ─► Send ─► ops → Feedback (with the page it came from and the window width, e.g. 390 px) · toast "Thanks. It went straight to the FloorTest team."
5th Keep / Not for me by a person (any desk, counted from their own activity) ─► the decision saves as usual ─► a card at the top of the page (in the page, not over it), once: "How's FloorTest working for you?" (no focus taken; shortcuts and the player carry on)
   ├─ Send ─► ops → Feedback ─► not asked again
   ├─ Not now (first time) ─► closes ─► asked once more after 10 further decisions (users.feedback_snoozed_at)
   └─ Don't ask again · a second Not now ─► closes ─► not asked again (users.feedback_asked_at, per person, every device)
```
Mobile menu: Floor · Collections · Queue · Prepare · More (a sheet: Send music, Contacts, Activity, How it works; from #594; the owner kept it on 17 Nov rather than option 47's menu without More, for now). Desktop sidebar: Floor · Collections · Review Queue · Prepare · Send music; at the foot, How it works then Settings. Contacts and Analytics (owner and A&R / Admin) are rows on Settings; Emails to senders is no longer linked from users' screens (option 47).
Any menu tap (desk, settings rail, ops): the tapped item lights up at once ─► the page's skeleton (loading.tsx) ─► the page. A thin lime line along the top only if nothing has arrived after 150ms.

## Contacts (option 59 A, 18 Nov)
```
More / Settings ─► Contacts (/dashboard/contacts) ─► People | Messages
   ├─ search (?q=) · Sort button ─► sheet "Sort by" ─► choose ─► list reloads (?sort=; Escape / tap outside / swipe down closes, focus back on Sort)
   ├─ chip (?show=) ─► list reloads · Show more (?n=)
   ├─ a new desk ─► Copy your link (copies, toast, ticks Getting started's sharing step)
   └─ a row ─► /dashboard/contacts/<id>
        ├─ Email ─► mail app · Note ─► ?compose=note#composer (composer on Private note, cursor in it)
        ├─ More ─► sheet: Copy email (toast) · Block / Unblock (owners, A&R / Admin) ─► confirm ─► saved
        ├─ phones: Conversation | Tracks N (?tab=tracks) · from 1024px both columns
        └─ a track ─► /dashboard/review?view=queue&s=all&t=<id>
```

## Plans
```
/dashboard/plans ─► choose plan
   ├─ billing switch off (beta) ─► /dashboard/plans/request ─► ops approves/declines ─► email
   └─ billing on (after beta) ─► /dashboard/checkout ─► paid (Paddle, to build)
```

## Sender
```
floortest.app/<handle> ─► Choose a track, or drop it on the page (or "Sending an EP? Send a folder" on Pro/Team)
   ─► details in one column (file row · title/artist · you · genre, mix, release, AI use as tap choices; "+ Add a message" / "+ Add artwork" on Team) ─► Send ─► "Check your email": 6-digit code ─► Send
   ─► upload in place (one bar, time left, Cancel; a dropped or stalled upload (no progress for 30 s) is tried again by itself up to 3 times once the phone is back online, from the start of that file with the same 15-minute link, saying so on screen; after that "The upload stalled…" / "Network error…" with the answers kept) ─► done: check, "Sent to <name>", receipt email (masked), Delivered → Listened → Downloaded → Replied ─► Open your receipt / Send another track. Several tracks in one send: each track is saved and waits (`tracks.receipt_due_at`); the request that saves the send's last track (the browser sends `send_size`) queues one "Delivered" email listing them all, each with its receipt link, and one "New tracks" email to the receiver, in the same transaction; if the rest never come (a refusal, Cancel, a closed tab), the 15-minute mail job sends what arrived 15 minutes after the latest track. A held track that arrives after its send's email gets its own. If the virus scanner is asleep or down (hold and scan, 26 Oct): done says "“Title” is received", it's being checked for viruses (up to 20 minutes), the receipt follows by email; no Open your receipt yet, artwork isn't attached; the 15-minute batch delivers it (or emails the sender if it's refused). A save that fails for any reason other than a refusal (database or storage hiccup) keeps the file; the sender's retry or the next batch finishes it
   Missing answers: each field says what to do and they're listed together above Send (each a link); nothing uploads until they're filled.
   The code email: tried twice; if it still doesn't go, the code screen says so ("didn't go through", or "bounced before" for an
   address that bounced) instead of waiting for an email that never comes (report, 29 Oct).
   A genre tapped in the receiver's brief arrives already chosen in the form.
Link closed / paused / full ─► the page says why in one card, no upload ─► your email, "Email me when it reopens" ─► one email when the link takes uploads again
   (after the receiver switches collection, moves the closing date or resumes: up to 50 sent just after the page answers, the rest nightly; nightly also for a pause that ended on its own or a re-route; a failed send is retried by the email queue every 15 minutes)

Receiver emails ─► instant "New track" (sent at once, one per send: a send of several is one "New tracks" email listing them; quiet hours hold it for the digest; the bell also shows a send as one row) · daily digest, 2-week nudge, first-track nudge, Played out reminder (written at 08:00 UTC, sent by the 15-minute email queue) ─► a failed send is retried with the same key, never sent twice ─► near the daily send limit these wait until after midnight UTC; sign-in codes, resets and receipts always go
```

## Offline kept tracks (iPhone and Android apps)
```
Prepare ─► "Save on this phone" switch on ─► kept tracks download (Saving n of N) ─► "N tracks saved"
Every later visit to Prepare ─► phone copy brought in line (new keeps saved, cleared/deleted tracks removed)
No connection ─► "You're offline" + SAVED ON THIS PHONE ─► tap to play (next plays on; lock screen / notification controls)
   signal returns mid-track ─► keeps playing (only an idle screen returns to the desk)
Switch off · sign out / reach sign-in · another account syncs · 30 days without opening Prepare online ─► copy wiped
```

## Share to FloorTest (iPhone and Android apps)
```
Files / Dropbox / WeTransfer … ─► Share ─► FloorTest ─► file copied into the app's inbox ─► app opens on Send
   ─► "Shared to FloorTest" box ─► type their link name ─► the file is already in the form ─► usual send
Not WAV/MP3 ─► "FloorTest takes WAV and MP3 files." · Remove ─► inbox cleared · sent ─► inbox cleared · unsent files clear after a day
```

## Editing the site (ops staff with Site content)
```
ops → Site content → Edit on the page ↗ ─► 60-second pass ─► floortest.app/<page> in draft + edit mode
   ├─ click text ─► type          ├─ click a list ─► panel ─► Apply
   ├─ text picked (tap, click or Tab) ─► size picker under it: Smaller · Default · Larger · Largest
   │     (Esc in the text jumps to the picker and back; a list's panel has the same Size row)
   ├─ click product image ─► choose file (resized to WebP)
   ├─ section bar, always shown above each home section in edit mode (no hover): drag ⠿ / ↑ ↓ / Hide · Show, 44px buttons
   └─ toolbar: Save draft · Publish (live + version) · Exit (ends preview, back to ops)
Sizes save as the page's `sizes` field ("headline:lg,faq:sm"); the server keeps only the fixed steps (sm, lg, xl) for that page's own text fields and drops anything else (`cleanField`, src/lib/content-fields.ts). The public page shows them too.
Edit mode is bound to the exact ops session that opened it (pass and cookie are signed with its token hash, 1-hour cookie): signing out of ops or that session timing out ends it at once. Saves 120/hour and uploads 30/hour per person; every draft save and publish is in the admin log.
```

## Ops (ops.floortest.app)
```
/ops-login (password + two-factor every time) ─► /admin (Overview: verdict, act now, queues, health)
   top bar: Overview · Support · Growth · Product · Trust & safety · Platform · Admin (picks the area)
   sidebar: Essentials (Overview, Inbox, Users, Moderation) + the open area's pages
   each page needs its permission, else ─► /admin/no-access
   phones: bottom bar Home · Inbox · Users · Safety · More (More ─► full menu)
   switch ops_shell on (admin redesign B, src/app/admin/shell/): the top bar and sidebar above are gone, instead
   rail (≥768 px): Overview · Support · Trust & safety · Growth · Product · Platform · Admin, each "N waiting"
      (Waiting on me, src/lib/ops-waiting.ts), then ⌘K and the profile (Sign out)
      ─► an area ─► the panel shows its pages (with counts), Next due (─► Open) and Today (waiting, past due)
      panel docked from 1100 px (‹ collapses it; the rail's panel button brings it back); narrower or collapsed,
      it opens over the page and Esc, a click away or a page change closes it
   top bar: Ops › area › page · ⌘K search · the time
   g then o / s / t / g / p / l / a ─► that area's first page
   phones: bottom bar Waiting (─► Overview) · Inbox · Users · Search (⌘K) · More (─► sheet with every area and page)
   /admin with ops_shell on (src/app/admin/overview/): "N things are waiting on you", the oldest, how many past due
      ─► Start with the oldest ─► that item's page (the oldest by arrival; due times per kind, KIND_DUE_MS)
      Waiting on me: due soonest first · All / Support / Safety / Growth / Platform (only areas you can act in)
         · 6 rows, then "Show N more" · j / k move, Enter opens the row's page, ? lists the keys
         row ─► its one action: Mark handled (Inbox, in place) or Review / Decide / Look into it / Open Jobs (─► page)
      Platform (Incidents or Jobs only): health score, checks not OK, latest open incident (─► Incidents), jobs today
      figures: tracks this week (14-day line), active receivers, waitlist (Waitlist), a month at list price (Revenue)
      phones: a tile per page with its count and first due (─► page), then the list
      nothing waiting ─► "Nothing is waiting on you" and the last thing handled
      Live (Users (view) or super admin): the server's read first, then GET /api/admin/feed every 30 s
         ─ only while the tab is visible, the card on screen, no data saver, not paused (Pause ─► Resume)
         ─ new rows fade in once · Announce ─► screen readers hear new rows · a row ─► the account / Takedowns / log
         ─ 403 ─► the card goes away
⌘K / Ctrl+K (any ops page, not over another dialog; src/app/admin/kit/Palette.tsx)
   ─► type ─┬─ people (Users (view) only; 2+ characters; name, @handle or email: the part before the @ unless you
            │    type an @, then the whole address; exact @handle first, then names starting with it; ≤ 8; 60 searches
            │    a minute per staff member; paletteSearch → src/lib/ops-palette.ts) ─► Enter ─► their account page
            ├─ pages this person may open ─► Enter ─► the page
            └─ actions (Keyboard shortcuts) ─► Enter ─► runs
   ─► Esc ─► closes, focus back where it was; keys pressed while it closes do nothing
? ─► the shortcuts on this screen (single keys never act in a field or under a dialog)
Users ─► Filters (type, plan, tag, joined, activity, security) ─► chips (✕ removes one) ─► 50 a page
   tick rows (≤ 50; Shift-click a range; j/k, x, Shift+J/K, ⌘A, Esc) ─► floating bar "N selected"
                     ┬─ Add tag ─► tag added to each ─► toast ─► admin log
                     └─ Suspend… (≤ 20) ─► confirm naming them (starts on Cancel) ─► reason ─► each: signed out, link
                        offline, email with appeal ─► toast ─► admin log
Users, ops_shell on (src/app/admin/accounts/crm/) ─► saved view tabs (?view=pro · unconfirmed · suspended · new) + today's
   filters and search ─► Table or List (?layout=list; phones: list)
   ─► click a cell (or Edit / e) ─┬─ tags: Enter or , adds a chip, Enter on empty saves ─► saveTags(answer) ─► ✓ + toast with Undo
                                  ├─ note: Enter ─► addNote(answer) ─► becomes the latest note ─► toast
                                  ├─ plan (super admin, one account) ─► setPlanFor(answer) ─► toast with Undo
                                  └─ status ─► Suspend… ─► confirm, reason required ─► suspendAccount(answer) ─► toast
      Esc cancels; a refusal shows under the cell ("… Old value kept.")
   ─► › or Enter on a row ─► record drawer (modal; a sheet on phones) ─► same fields · Open full record · Suspend…
      ─► Esc ─► focus back on the row
   ─► tick rows ─► bulk bar: Add tag · Suspend… · Export CSV (picked rows, super admin) · Clear
Feedback ─► New / Planned / Fixed / Won't do (OpsButton) ─► spinner after 150 ms ─► ✓ in place + toast; a refusal
   ("That isn't a feedback status", "That feedback is gone") under the switch with Retry
Growth ─► Growth & decisions ─► findings · funnel · projection · sources · cohorts · pipeline
Growth ─► Notices (permission Announcements) ─► title (80) · one line of detail (200) · optional /link · show from · update starts · update ends · hide after
   ─► Add notice ─► admin log "created notice"; Edit (?edit=id) ─► "edited notice"; End early (confirm) ─► "ended notice"
   lists Showing now · Upcoming · Past; the dashboard strip follows within 30 s (one cached read per server, lib/site-notices.ts)
Moderation ─► search ─► pick a track ─► Play, only with an open takedown claim (5-minute file link; admin log "played track"; otherwise 404 + "refused play")
   ─► Keep ─► marked reviewed (tracks.ops_reviewed_at/by; "Kept by @x" on the track, a Reviewed chip in results; admin log "reviewed, kept")
Moderation, ops_shell on ─► the signal queue (takedown claim · blocked sender · late scan, newest first) ─► pick a row (j/k)
   ─► Keep (a) ─► reviewed by @you, row leaves, next row opens, rail count drops
   ─► Remove (x) ─► reason asked ─► track and file gone, next row opens
   ─► Block sender (b) / Block everywhere ─► asked first ─► stays on the row
   ─► Play (Space) only with an open takedown claim; late scan ─► Jobs
Jobs ─► Run now (per job, src/lib/cron-jobs.ts: the scheduled code, under the job's lease)
   ─► email queue, virus check: any time · daily emails, backup and clean-up: only after a failed or missed run, asks
   first; backup is the super admin's ─► toast; the run shows in Recent runs; admin log "ran job"
Queue buttons (Inbox handled/reopen, Verification approve/not yet, Plan request approve/decline, Incident handled)
   ─► the action answers in place (src/lib/ops-result.ts, OpsForm): no reload, buttons locked while it
   works, success in the toast, a refusal under the form
Held sends (Email log / account Resend, Invites Resend, Waitlist Invite and "Invite the oldest" (after its confirm),
Plan request approve/decline) ─► email queued 8 s ahead ─► toast "<what happened> · Sending in 5 s · Undo" counting
   5 → 0 (read out once; hover or focus pauses the count, never past 7 s after the answer, so Undo always reaches
   the server inside its 8 s; src/app/admin/kit/core.ts heldLeft)
   ├─ Undo or ⌘Z / Ctrl+Z ─► undoSend ─► toast "Not sent" (row back: person waiting again, request pending again,
   │   page refreshed by the action) or "Too late: it was sent"; admin log "cancelled"
   └─ count ends ─► "· Sent", Undo gone ─► closes after 2.5 s ─► the email goes at 8 s (Email log: logged / sent)
   ─► Verification approve works only while that person's request is waiting (identity_status 'pending'); any other
      account answers "Account not found" (src/lib/identity-approve.ts)
   ─► Block sender for @them / Block everywhere / Remove track… (confirm)
Verification (owner, 1 Nov: reason and proof for every staff verification; src/lib/verification-proposals.ts)
   ├─ Proposals waiting ─► account, proposer, reason, links, proof (thumbnails / PDF names ─► /api/admin/verification-proofs/[id])
   │     approver (not the proposer) ─► Approve ─► Verified + "verified" email once + decided by/at + admin log
   │                                 └► Decline… ─► note (required) ─► declined, kept in the history (no email)
   │     the proposer ─► Withdraw
   ├─ request waiting ─► check the code in their profile ─► Approve (direct or approve holders, only while their request is waiting with an https link: email, recorded as an
   │     approved proposal, source own_request) / Forward for approval (plain Verification: the account's Propose form) / Not yet (reason emailed)
   └─ Verify someone directly ─► @handle or email (≤ 10) ─► their account
Account ─► Verified mark ─┬─ not verified ─┬─ direct (super, verification.direct) ─► Verify profile… ─► reason (10–500) + links
                          │                │     and/or files (PNG/JPEG/WebP/PDF, ≤ 5, ≤ 10 MB) ─► confirm ─► files to the private
                          │                │     bucket (signed upload) ─► checked by size and first bytes ─► Verified + email + approved proposal
                          │                └─ Verification only ─► Propose verification… ─► same fields ─► Send for approval ─► pending
                          │     refused: already verified · suspended · email unconfirmed · a proposal already waiting · no proof
                          ├─ proposal waiting ─► shown with its proof; Withdraw (its proposer) / approve in Verification
                          ├─ verified ─► Remove verification… ─► reason ─► confirm ─► mark gone + reason emailed + admin log
                          └─ History (fold) ─► every proposal: who, when, reason, links, proof, decision
```

## Collection share links (switch `sharing`; off on the live site)
```
Owner: collection page ─► Share links ─► New share link ─► address shown once ─► Add people (email / @company.com / @username)
Recipient: /c/<id> ─► signed in with a confirmed email? ─┬─ yes ───────────────────────────────┐
                                                        └─ no ─► email ─► 6-digit code (10 min) ┤
   on the list? ─► access notice ─► tick ─► the collection (listen; download if allowed), 12 h ─┘
   not on it ──► ask to join (name, note) ─► owner: bell + grouped email (≤ 1 an hour)
                    ─► Approve (permission, days) / Decline / Block ─► requester emailed ─► opens the link again
Reset ─► new address, every session on the old one ends · Revoke ─► link gone · Remove person (confirm) ─► their sessions end
Account added by @username ─► email + bell ─► Collections → Shared with you to listen ─► /c/a.<n> (signed in) ─► notice ─► listen
   signed out ─► "Log in to open" ─► /login ─► back to /c/a.<n> · signing out ends the visit
Owner bell: first visit by each person · downloads · "may have your link" (10+ unknown addresses in an hour; emailed) · requests paused
```

## Account teams (switch `teams`; off on the live site, where teams work only on an ops super-admin's desk for the owner's testing)
```
Owner/Admin: Settings → Team ─► Invite (email, role) ─► email with /join/<invite> (7 days)
Invitee ─► /join/<invite> ─┬─ signed in with that email ─► "You're signed in as <email>" ─► Join ─► team desk opens
                           ├─ signed out ─► Log in (comes back) / Create your login, with a password or Google (no invite code: the invite is remembered for an hour in `ft_team_invite`, and Google sign-up also finds a live invite sent to that Google-confirmed email, whichever button they started from) ─► joined
                           └─ other email ─► "sent to m•••@g•••.com, log in with that email" (never the full address)
   (anyone not signed in with the invited email sees it masked: m•••@g•••.com)
Desk bar ─► Switch desk ─► your own desk | each team (role shown)
Lost the team desk (removed, seat paused, teams off, account suspended) ─► pages show your own desk
   a change made from the old desk ─► refused ─► your own Floor with "You don't have access to that team's desk any more, so nothing was changed" (?desk=ended)
Member reply ─► approval off ─► sent │ approval on ─► held ─► approver / owner / admin: edit ─► Approve and send | Don't send
Member Keep / Not for me on an owner's or admin's call ─► refused (desk refreshes); owner/admin can change anyone's
Owner-only or admin-only page as a member ─► Settings → Team (?denied)
```

## Email links and errors (owner, 31 Oct)
```
Email link ─► page with one message and one action
   valid ─► the step (Confirm my email | Confirm new email | Unsubscribe | Join … | Email me a code) ─► done page
   signed in as someone else ─► "Sign in to confirm" | invite: Sign out, then open the invite again
   invalid, expired, used or switched off ─► one answer ("Link not recognised" / "That link didn't work" / "This link isn't available")
Page fails ─► public page: "This page didn't load" ─► Try again | Go to FloorTest
            desk page: same message inside the desk menu ─► Try again | Back to the Floor
            after an update: reloads once by itself, then "FloorTest was just updated" ─► Reload
            root layout fails: global-error ─► Reload
No such page ─► "Nothing on this link" (Go to FloorTest | Your desk) · desk: "Nothing here" (Back to the Floor) · receipt: Email me my sends
```
