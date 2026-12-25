---
name: FloorTest
description: The receiving desk for new music. A dark DJ booth, calm and technical, with one light that matters.
colors:
  booth-black: "#101010"
  booth-panel: "#171717"
  booth-card: "#1d1d1d"
  booth-raised: "#292929"
  booth-line: "#2c2c2c"
  booth-line-strong: "#3a3a3a"
  bone: "#efefef"
  mute: "#a1a1a1"
  dim: "#939393"
  faint: "#939393"
  cue-lime: "#d5ff48"
  field: "#737373"
  button: "#efefef"
  on-button: "#0d0d0d"
  danger: "#ff6b5a"
  day-paper: "#f9f9f9"
  day-panel: "#efefef"
  day-card: "#ffffff"
  day-raised: "#e3e3e3"
  day-line: "#e0e0e0"
  day-ink: "#0d0d0d"
  day-mute: "#4b4b4b"
  day-dim: "#646464"
  day-faint: "#646464"
  day-lime-text: "#4a6400"
  day-danger: "#b92e1b"
typography:
  display:
    fontFamily: "-apple-system, BlinkMacSystemFont, Segoe UI, Roboto, system-ui, sans-serif"
    fontSize: "34px"
    fontWeight: 700
    lineHeight: 1.1
    letterSpacing: "-0.5px"
  headline:
    fontFamily: "-apple-system, BlinkMacSystemFont, Segoe UI, Roboto, system-ui, sans-serif"
    fontSize: "28px"
    fontWeight: 700
    lineHeight: 1.1
    letterSpacing: "-0.5px"
  stat:
    fontFamily: "JetBrains Mono, monospace"
    fontSize: "30px"
    fontWeight: 700
    lineHeight: 1
    fontFeature: "tnum"
  body:
    fontFamily: "-apple-system, BlinkMacSystemFont, Segoe UI, Roboto, system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: "1.25rem"
  label:
    fontFamily: "-apple-system, BlinkMacSystemFont, Segoe UI, Roboto, system-ui, sans-serif"
    fontSize: "11px"
    fontWeight: 700
    lineHeight: "1rem"
    letterSpacing: "1px"
  accent-serif:
    fontFamily: "Instrument Serif, serif"
    fontWeight: 400
rounded:
  control: "8px"
  card: "12px"
  panel: "16px"
  sheet: "22px"
  pill: "9999px"
spacing:
  related: "8px"
  group: "12px"
  block-phone: "16px"
  block-desktop: "24px"
  gutter-phone: "16px"
  gutter-desktop: "32px"
components:
  button-primary:
    backgroundColor: "{colors.button}"
    textColor: "{colors.on-button}"
    rounded: "{rounded.control}"
    padding: "10px 16px"
  button-ghost:
    backgroundColor: "transparent"
    textColor: "{colors.bone}"
    rounded: "{rounded.control}"
    padding: "10px 16px"
  button-danger:
    backgroundColor: "transparent"
    textColor: "{colors.danger}"
    rounded: "{rounded.control}"
    padding: "10px 16px"
  button-small:
    padding: "6px 12px"
    height: "36px"
  input:
    backgroundColor: "{colors.booth-card}"
    textColor: "{colors.bone}"
    rounded: "{rounded.control}"
    padding: "10px 12px"
  card:
    backgroundColor: "{colors.booth-card}"
    rounded: "{rounded.card}"
    padding: "16px"
  panel:
    backgroundColor: "{colors.booth-card}"
    rounded: "{rounded.panel}"
    padding: "16px"
  dialog:
    backgroundColor: "{colors.booth-panel}"
    textColor: "{colors.bone}"
    rounded: "{rounded.panel}"
    padding: "20px"
  chip:
    backgroundColor: "{colors.booth-card}"
    textColor: "{colors.mute}"
    rounded: "{rounded.pill}"
    padding: "6px 12px"
  chip-selected:
    backgroundColor: "{colors.bone}"
    textColor: "{colors.booth-black}"
---

# Design System: FloorTest

## Overview

**Creative North Star: "The Booth at 2am"**

FloorTest looks like the inside of a DJ booth late in a set: near-black, quiet, with one light that matters. Everything is ink and bone; a single lime accent marks what is live, current or waiting, the way a cue light does on a deck. Nothing glows for decoration. The interface is a working surface for people deciding quickly, often on a phone between gigs, so it is dense, technical and calm rather than expressive.

Words are set in the device's own sans and figures in a monospaced face, which gives every screen the feel of gear: counts line up, durations and BPM read like readouts. Depth is quiet. Surfaces step up in tone, not in shadow, and only things that float (menus, dialogs, toasts) cast one. Day theme is the same booth with the lights on: neutral off-white paper, a dark green where lime would be unreadable, and black main buttons.

**Key Characteristics:**
- One accent, Cue Lime, reserved for the current place, live states and counts that need attention.
- The system sans for words, JetBrains Mono for readouts (counts, durations, BPM); Instrument Serif italic only as a home-page accent.
- Tonal layering for depth; shadows only on floating things.
- Four corner radii by role, nothing in between.
- Dense, scannable rows; decision-time actions always visible.
- Night is the default; the navigation stays dark in both themes.

**New look, page by page (19 Dec).** The desk's frame, the Floor, Search and the first Settings page wear the new website design, with the widths in `docs/04-design.md` ("The new website design"). The new colours are on every page of the website (20 Dec). The rest of this file describes the layouts and shapes that have not moved yet.

## Colors

Booth Black and Bone carry almost everything; Cue Lime is the one light.

### Primary
- **Cue Lime** (`cue-lime`): accent text and icons, thin edges, live dots, progress bars, a switch that is on, count badges and focus rings at night. By day it becomes `day-lime-text`, and a count turns black with white on it.

### Neutral
- **Booth Black** (`booth-black`): the page. Day: `day-paper`.
- **Booth Panel** (`booth-panel`): floating surfaces: menus, dialogs, sheets. Day: `day-panel`.
- **Booth Card** (`booth-card`): sections, cards, rows and inputs. Day: `day-card`.
- **Booth Raised** (`booth-raised`): raised and active items (the current nav item, a pressed key). Day: `day-raised`.
- **Booth Line** (`booth-line`) and **Booth Line Strong** (`booth-line-strong`): 1px borders and dividers. Day: `day-line`.
- **Bone** (`bone`): main text, and "ink on this theme": a Bone fill flips dark by day. Day: `day-ink`.
- **Mute** (`mute`): secondary text and section eyebrows. Day: `day-mute`.
- **Faint** (`faint`): meta, help text and labels; `dim` is now an alias of it. Day: `day-faint`. **Field** (`field`, #737373, day #6a6a6a): edges of fields and of things you press.
- **Danger** (`danger`): destructive actions and errors only. Day: `day-danger`.

### Named Rules
**The One Light Rule.** Cue Lime appears where a live signal, the current place or a waiting count is, and nowhere else. The main button is light at night and black by day, one per area; if two compete, one of them is wrong.

**The Bone Not White Rule.** Never hard-code white in the app. Bone is the theme's ink and flips by day; only things drawn over artwork or a QR code stay white.

**The Token Only Rule.** Every colour comes from a token so both themes work. A hard-coded hex is a Day-theme bug waiting to happen.

## Typography

**Display Font:** the system sans (-apple-system, Segoe UI, Roboto, system-ui), owner 28 Oct
**Body Font:** the system sans
**Readout Font:** JetBrains Mono (variable, self-hosted: the files are in `src/app/fonts/`, loaded with `next/font/local`, nothing fetched from Google), for counts, durations and BPM (`font-mono`)
**Accent Font:** Instrument Serif italic, home page only (the headline's second line and the preview line under the claim box)

**Character:** Plain words in the device's own face; figures in mono read like gear. Hierarchy comes from size, weight and spacing.

### Hierarchy
- **Display** (700, 32–34px, 1.1, -0.5px): the Floor greeting only.
- **Headline** (700, 28px, 1.1, -0.5px): page titles.
- **Stat** (700, 30px, 1, tabular figures): numbers that are the point of a tile.
- **Body** (400, 13px, 20px): the default on dashboard pages. Dense rows and prose may use 12px and 14px.
- **Label** (700, 11px, 1px tracking, uppercase, Mute): section eyebrows. The same 11px size in Faint carries meta lines.

### Named Rules
**The One Eyebrow Rule.** Section titles use the 11px bold spaced-caps eyebrow in Mute. No other eyebrow style exists.

**The Size Brings Its Leading Rule.** Each type role carries its own line-height; never set a size without it.

## Layout

Phones first, with 16px side gutters, no sideways scroll, and nothing hidden behind the floating tab bar (main content has bottom padding). Desktop has a 248px dark rail and 32px gutters. Spacing runs on a 4px scale: 8px between related lines, 12px between groups, 16px between blocks on phones and 24px on desktop. Rows are equal width on phones; action groups align right on desktop.

Decision-time information stays visible (play, Keep, Not for me, reply, and the signals that change a decision); file and sender admin folds into a single closed Details disclosure, never deeper than one tap. Tabs react on tap and keep their place on screen while content loads, so nothing reflows.

## Elevation & Depth

Flat by default, layered by tone. Surfaces step from Booth Black (page) to Booth Card (sections and rows) to Booth Raised (active), and borders separate what tone does not. Only floating things cast shadows. The navigation rail is the one tactile exception: a dark panel whose keys sit raised with an inset highlight, like hardware.

### Shadow Vocabulary
- **Pop** (`box-shadow: 0 24px 48px -12px rgb(0 0 0 / 0.6), 0 2px 6px rgb(0 0 0 / 0.4)`): menus, dialogs and toasts.
- **Lift** (`box-shadow: 0 2px 6px rgb(0 0 0 / 0.55)`): a raised key or card.
- **Tactile panel** (`box-shadow: inset 0 1px 0 rgb(255 255 255 / 0.08), 0 2px 4px rgb(0 0 0 / 0.5), 0 14px 30px -6px rgb(0 0 0 / 0.75)`): the navigation rail only.
- **Glass** (the phone's player and menu pair, the laptop's player bar): frosted black glass (owner, 16 Nov: neutral, no green, no colour from the page behind): `--glass` over `blur(30px) saturate(0)`, a 1px `--glass-line` hairline, an inset `--glass-hi` top edge and one `--glass-shadow` under it (`0 12px 22px` under the pair, `0 14px 30px` under the laptop bar). Night: `rgb(8 8 8 / 0.84)`, white at 9%, white at 7%, black at 50%. Day: white at 80%, ink at 7%, white at 95%, `rgb(20 20 20 / 0.16)`. The selected tab's pill is `--glass-on` (night: black at 42%; day: ink at 7%). Without blur support: solid `--glass-solid` (night `#0c0c0c`, day Booth Card).

### Named Rules
**The Floaters Only Rule.** Page cards have borders, not shadows. If it doesn't float above the page, it doesn't cast a shadow.

**The No Nesting Rule.** A card never holds another card.

## Shapes

Four corner radii, chosen by role: controls 8px (buttons, inputs), cards 12px (rows, readout panels, toasts), panels 16px (sections, dialogs, menus), sheets 22px (phone sheets, the floating nav). Pills are fully round and used for chips, badges and tags. Borders are always 1px Booth Line. Icons are drawn line icons on a 24 grid with a 1.8 stroke.

## Components

### Buttons
Tactile and plain: they say what you get ("Download kept", "Clear kept").
- **Shape:** gently rounded (8px).
- **Primary:** the main button colours (`--desk-pri`: light at night, black by day), 10px × 16px; one per area. Hover dims it to 90%.
- **Ghost:** transparent with a 1px Booth Line border and Bone text; hover darkens the border to Mute and fills Booth Card. The secondary action.
- **Danger:** transparent with a red outline and red text; confirmation dialogs use solid red for the final yes. Destructive actions always confirm.
- **Small:** 12px bold, 6px × 12px, at least 36px tall on desktop and 44px on touch screens.
- **Press:** scale to 0.97 on press, instantly (0 ms on the way down; the release eases back over 150 ms); transitions are 150ms ease-out on colour, background, border and transform only.
- **Touch:** buttons, links, fields, labels and summaries carry `touch-action: manipulation` (base layer, `globals.css`), so a tap never waits 300 ms for a possible double-tap zoom on mobile Safari; pinch zoom and scrolling still work. Checked by `e2e/tap-response.spec.ts` (speed fixes phase 1, 2 Nov).

### Chips
- **Style:** pills on Booth Card with Mute text; filters and tabs are chips or segmented controls, never buttons.
- **Selected:** a Bone fill with Booth Black text (it flips by day).

### Cards / Containers
- **Corner Style:** cards 12px, sections 16px.
- **Background:** Booth Card.
- **Shadow Strategy:** none (see The Floaters Only Rule).
- **Border:** 1px Booth Line.
- **Internal Padding:** 16px; 12px in dense lists.

### Inputs / Fields
- **Style:** Booth Card fill (pure white by day), 1px Booth Line border, 8px radius, 10px × 12px padding.
- **Focus:** the border turns Cue Lime at 70% with a soft 2px lime ring; every focusable element also gets a 2px Cue Lime outline with a 2px offset.
- **Labels and help:** labels above in 11px caps; help text 11px Faint below; field borders use Field; required fields marked "Req". On touch screens inputs are 16px text so phones don't zoom.

### Navigation
- **Laptop (1024px up):** a menu that is always open, 248px wide, on the panel colour, in Night and Day. Five places (Floor, Collections, Queue, Prepare, Send), a divider, then Contacts, Activity, Analytics (owner and A&R / Admins) and How it works, then the five newest callouts and projects with their covers. The current place is lime on a raised row; the Queue count is a quiet mono figure.
- **Tablet (600 to 1023px):** the same menu, 272px, sliding in from the Menu button over a dimmed page.
- **Phones:** a flat bar across the bottom with the same five places, and the small player above it. The current place is lime.
- **Every width:** Search, Notifications and Settings are three round buttons at the top right.

### Dialogs and Sheets
One shell: Booth Panel, 16px radius, Pop shadow, a scrim behind modal ones. Escape closes, focus is trapped and starts on the first control. Phones get a bottom sheet, desktop a centred box.

### Ops kit (admin redesign B, 1 Nov)
The shared controls of the ops area, `src/app/admin/kit/` (look in `kit.css`, rules in `core.ts`, tested by
`tests/ops-kit.test.ts`, `tests/ops-palette.test.ts` and `e2e/ops-kit.spec.ts`). They use the app's tokens, so day and
night follow the theme.
- **Glass only on what floats:** the ⌘K palette, toasts and the bulk bar (blur 22px, saturate 170%, a hairline edge).
  Panels, the rail and dialogs stay solid. Only the newest toast is glass. Reduced transparency makes all of them solid.
- **OpsButton:** presses scale to .97 with no delay (set on pointerdown itself as `data-pressed`, so a touch shows it
  on the next frame, not when the browser decides it is a press); the label gives way to a spinner after 150 ms, then "✓ …" in the
  same space for 1.2 s; a refusal shows under it in danger text with Retry. Its size never changes while it works.
- **Toasts:** bottom centre (above the phone bar), up to three, newest last, Undo 44px with its ⌘Z hint.
- **Confirm:** the Dialog shell with the affected names in a well, a reason field when asked, focus on Cancel.
- **Palette:** 620px wide, 12% from the top, 52px input, 44px rows; the active row is raised with a 2px lime edge.
- **Selection:** violet tint on picked rows, a 3px violet edge on the current one; checkboxes 20px in 44px targets.
  The bulk bar sticks to the bottom of the screen after the table, so it never covers the last row.
- **Motion:** transform and opacity only, 220 ms on the house curve (380 ms until the speed fixes, 2 Nov); reduced
  motion keeps fades.
- **InlineEdit:** a cell is a button showing its value (an outline on hover, the lime focus ring); click or Enter opens
  the field in place (ink-3, 2px lime outline, caret at the end). Tags are 28px chips with a 28px × (36px on touch);
  Enter or a comma adds one, Enter on an empty field saves. A select keeps its old value with a small spinner until
  the save answers; ✓ shows in lime for 1.2 s; a refusal shows under the cell in danger text. Fields are 16px and
  44px tall on phones.
- **Segmented:** a radio group in an ink-2 well with 3px padding; the chosen option sits on an ink-4 highlight that
  slides with translateX and scaleX (never width); arrows, Home and End move. 36px tall, 44px on touch.

### Ops shell (admin redesign B, step 2, 1 Nov; switch `ops_shell`)
`src/app/admin/shell/` (layout in `shell.css`, model in `model.ts`, tested by `tests/ops-shell.test.ts` and
`e2e/ops-shell.spec.ts`). Replaces the top tabs and sidebar when the switch is on; never both.
- **Grid from 768px:** rail 64px | panel 256px | page. The panel docks from 1100px unless collapsed; narrower or
  collapsed, a rail button opens it over the page (280px, a 35% dim on the page, Esc closes). Below 768px: the page
  alone with the phone bar.
- **Hover (owner, 3 Nov: "the menu in ops should respond to the mouse hover"):** with a mouse (`(hover: hover) and
  (pointer: fine)`), resting 150ms on an area shows its panel (over the page, no dim, focus stays put; docked, the panel
  switches to it); leaving the icon and the panel for 300ms puts it back, Esc too. A click pins it as before; touch,
  taps and keys are unchanged. While the panel shows an area, that area's name tip stays hidden (the panel names it).
- **Rail:** solid ink-2, 44px icon buttons with 13px corners, the current area on ink-4 with a lime icon, a lime count
  badge (dark text) on areas with something waiting, the name as a tip on hover and focus. ⌘K and the initials at the
  bottom; the initials open a small glass card with name, role and Sign out.
- **Panel:** solid ink-2 (B fix 9), 44px page rows, the current one ink-4 with a lime icon; lime counts for what waits,
  faint numbers for quiet counts. Next due is an ink-3 tile with an Open button; Today is two ink-3 figures, amber
  when something is past the 3-hour target.
- **Top bar:** the shell's one glass layer, a 16px-corner capsule floating 12px in: breadcrumb, ⌘K field (300px from
  1024px), live dot and time. On phones it keeps the crest and the page's name.
- **Phone bar:** a floating glass capsule 12px from the edges and 8px above the home bar, five 56px targets; More
  opens the app's Dialog as a bottom sheet with every page (16px text).
- **Motion:** the panel's pages rise once per view (admin-rise, 200ms, no stagger); opening over the page slides 8px in 240ms;
  reduced motion keeps fades; reduced transparency makes the glass solid.
- **Phones and touch (step 6):** 44px targets on every touch screen (`pointer: coarse`), not just below 768px, because
  a phone held sideways gets the rail and the Users table. Safe areas on all sides: the page, the phone bar and the
  sheets pad by the notch and the home bar; the rail's column grows by the left inset. Below 520px tall the rail drops
  the crest and its areas scroll on their own, search and the profile pinned. Scroll padding keeps focus clear of both
  bars. Names that show a count read it in the same words ("Inbox, 2 waiting"; the initials lead the profile's name).
- **Overview inside the shell (owner, 2 Nov):** /admin is today's Overview (verdict, Act now, Tracks received, Health, this
  week, Is it working?, Waiting on you, Recent activity) in both navigations; with the switch on it fills the shell's page column
  (same 1240px main as before). The "Waiting on me" Overview and the Live card below are kept in code
  (`src/app/admin/overview/`) but not shown.
- **Live card (Overview; not shown since 2 Nov, kept in code):** an admin panel under Platform (beside it from 768px, one column from 1280px). Header: a lime
  live dot (faint when paused or not updating), "Live", Announce (a pressed toggle) and Pause / Resume. Eight
  one-line 44px rows (kind icon, words truncated, mute time), with room kept for all eight so nothing moves. New rows
  fade in once (200ms, 4px drop, no stagger); reduced motion: no animation.
- **Arrival motion across ops** (`admin.css`, owner in the Desk 2 Nov, speed fixes phase 1; replaces the 1 Nov slow,
  watchable ~1.5 s bars): everything arrives together, no stagger and no delay. Panels rise 6px in 200 ms; bars grow
  in 220 ms; lines draw in 250 ms (the area under them fades in by 250 ms); gauge ticks light in 200 ms; numbers count
  in 250 ms (`CountUp.tsx`). Nothing on arrival runs over 250 ms (`e2e/ops-motion.spec.ts`). Reduced motion: nothing
  moves (the site-wide rule in `globals.css` drops every animation) and numbers show their value at once.

### Review Row (signature)
The heart of the desk: play button, title and artist, a waveform, the Listened tag, BPM and length in tabular mono, all in one dense row that scans like a crate. Selecting a row opens the review panel below with Keep / Not for me always in reach.

## Do's and Don'ts

### Do:
- **Do** use Cue Lime for live signals, the current place and waiting counts only; the one main action per area takes the main button colours.
- **Do** take every colour from a token so Night and Day both work.
- **Do** use the four radii by role (8 / 12 / 16 / 22px) and pills for chips.
- **Do** keep text at 4.5:1 or better against its actual surface in both themes (WCAG 2.2 AA).
- **Do** keep touch targets at 44px on touch screens.
- **Do** animate only transform and opacity: entering 150–250ms ease-out from opacity 0 and scale 0.97; reduced motion keeps fades and drops movement.

### Don't:
- **Don't** hard-code white or any hex in components.
- **Don't** add shadows to page cards or nest a card inside a card.
- **Don't** introduce a second typeface outside the home-page serif accent.
- **Don't** add a second accent colour or a gradient for decoration.
  The owner (17 Nov): no coloured glow or shade behind any page; the background stays plain near-black. Glass stays for the player and menu.
- **Don't** repeat on the page what it already says (no status chip matching the selected tab, no stat shown twice).
- **Don't** animate keyboard-driven actions (K, X, U, Space) or start anything from scale 0.

## Privacy and consent (owner's rule, every app)

No tracking pixel, analytics, session replay, ad tag, social or video embed, or other third-party script loads until the user clicks **Accept** on the cookie banner.

- Before Accept: zero requests to analytics, ads or pixel hosts, and no non-essential cookies or storage IDs. These scripts are loaded only by the consent code, never hard-coded.
- Reject, or closing the banner, loads nothing. The choice is saved; a "Cookie settings" link in the footer reopens it. Reject is as easy as Accept: same size, same screen.
- Embeds (YouTube, Instagram, maps, booking widgets) show a placeholder that loads on click.
- Fonts are self-hosted (served from our own domain, e.g. `next/font`): no Google Fonts, Adobe Fonts/Typekit or other font or CDN requests before consent. Same for icons, libraries and images from third-party CDNs.
- No user data goes to a third party server-side before consent either.
- Only exception, strictly necessary: a bot check on the forms that need it, and the payment provider on checkout, loaded only on those pages and listed as strictly necessary in the cookie policy.
- Check before shipping: private window, DevTools Network, cleared storage: nothing third-party before Accept, still nothing after Reject.
