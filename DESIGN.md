# Design System — GetGo

> Read this before making any visual or UI decision. Values here are decisions, not
> defaults. The rationale column matters as much as the value — if you're about to
> deviate, the reason it was chosen is written down so you can tell whether your case
> is actually different.

## Product Context

- **What this is:** a social quest diary for sidequests. Browse real sidequests other
  people actually went on in London, save the ones you want to do, post the ones you did.
- **Who it's for:** 18-25, recent London transplants, solo or duo, actively hunting for
  things to do. On the first surface they arrive **cold from a TikTok link** with no
  account, no XP, no rank, and nobody to compete with.
- **Space:** discovery / save-list social. Peers: Beli, Letterboxd, Polarsteps, Atlas
  Obscura. Direct competitor: thesidequest.world.
- **Project type:** mobile web first (the validation surface), Expo native second. Same
  visual system, different first client.

### The memorable thing

> **"i didn't know london had this in it."**

Every decision in this file serves that one sentence. It encodes quality as *surprise*.
The alternative framing — "real people actually did this" — pushes the design toward
receipts and evidence (timestamps, counts, faces, rawness) and away from the thing that
makes someone save a quest. Doneness is the proof; quality is the promise. **Design for
the promise. Let the rarity count carry the proof.**

If a proposed change doesn't serve that sentence, it needs a different justification.

## Aesthetic Direction

- **Direction:** Editorial — specifically *found evidence*. An archive of proof that
  London is stranger than you thought.
- **Decoration level:** minimal, tending intentional. Warm paper ground, hairline rules,
  photographic grain. No illustration, no pattern, no texture beyond grain.
- **Material metaphor:** cheap printed card. Cloakroom stubs, museum vitrine labels,
  rubber date stamps, the back of a ticket. A post is a stub someone kept.
- **Mood:** quiet, specific, slightly jealous curiosity. The target first reaction is
  *"wait — where is that?"*, aimed at the photograph and the city, never at the app.
- **Reference points:** Atlas Obscura (calm), Letterboxd (grid density), Beli (invisible
  chrome), Barbican signage, London Transport Museum ephemera.
- **Deliberately nothing of:** thesidequest.world.

### Why quiet, when the category is loud

thesidequest.world is live on both stores, claims 50,000+ players, and runs Clash Display
+ DM Sans on `#0A0A0A` with `#E8FF47` acid yellow, nav reading "XP & streaks" / "The
Lobby". It owns the loud gamified lane and you cannot out-loud it at 1/50th the user
count. More importantly: gamified chrome on a cold web landing is **a bill for a game the
visitor hasn't joined** — a visible XP counter tells a stranger "you are at zero and
everyone here is ahead of you." The open lane is quiet.

This direction was reached independently by two design voices that did not see each
other's reasoning. They converged on: warm light ground, Fraunces, rarity-as-typeset-fact,
zero gamification chrome, no bottom tab bar on web.

## Typography

Three faces, one job each. All free, variable, self-hostable; subset to ~95KB woff2 total,
which matters on cold mobile web.

- **Display — Fraunces** (Google Fonts). Variable old-style serif. Set `WONK: 1`,
  `SOFT: 0`, `opsz: 72-144` at display sizes. The wonk axis gives odd ball terminals and a
  crooked *g* — it reads printed and slightly inky rather than "editorial serif template."
  Wordmark, quest titles, stamp-block values.
- **Text — Schibsted Grotesk** (Google Fonts). A grotesque with quirks that survive at
  14px. Warm where Inter is clinical. **Deliberately not DM Sans** — the competitor uses it.
- **Stamped data — Martian Mono** (Google Fonts), semi-condensed. Counts, rarity ordinals,
  postcodes, cost, durations, dates, filter and tab labels. **Never prose.** Confining mono
  to facts is what stops it reading as gamified telemetry.
- **Code:** JetBrains Mono (dev surfaces only, never in product UI).
- **Loading:** self-host subset woff2. Google Fonts CDN acceptable in dev only — a cold
  TikTok visitor on 4G pays for every extra connection.

### Scale (mobile, 390pt viewport)

| Role | Face | Size / Line | Weight | Tracking |
|---|---|---|---|---|
| Hero quest title | Fraunces | 40 / 40 | 400 | -0.02em |
| Detail title | Fraunces | 30 / 32 | 400 | -0.015em |
| List quest title | Fraunces | 20 / 23 | 500 | -0.01em |
| Stamp value | Fraunces | 22 / 22 | 500 | -0.01em |
| Wordmark | Fraunces | 22 | 400 | -0.01em |
| Body / caption | Schibsted Grotesk | 16 / 24 | 400 | 0 |
| Grid tile caption | Schibsted Grotesk | 15 / 20 | 400 | 0 |
| Secondary | Schibsted Grotesk | 14 / 20 | 400 | +0.005em |
| Button label | Schibsted Grotesk | 15 / 15 | 600 | +0.01em |
| Data line (UPPERCASE) | Martian Mono | 12 / 12 | 500 | +0.08em |
| Micro label (UPPERCASE) | Martian Mono | 10 / 12 | 500 | +0.12em |

Numerals use `tabular-nums` everywhere a count appears.

## Color

**Approach:** restrained. Warm light, single ground. **No dark mode at launch** — the
first client is a cold web landing; one ground, done properly, beats two done adequately.

| Token | Hex | Role |
|---|---|---|
| `--ground` | `#F3EEE4` | bone. The page. |
| `--surface` | `#FFFDF8` | card stock. Stamp blocks and sheets. |
| `--ink` | `#17150F` | warm near-black. All primary type, rules, action bar. |
| `--ink-muted` | `#6B6558` | captions, metadata, inactive tabs. |
| `--rule` | `#DCD4C4` | 1px hairlines and borders. |
| `--brand` | `#2C5545` | forest green. **Identity only.** |
| `--mark` | `#D6472A` | stamp red. **Rarity only.** |
| `--saved` | `#2A3CC7` | biro blue. Saved state in the native app. |
| `--error` | `#8A3B2E` | brick. Never pure red — red is spoken for. |

No `warning` or `info` colors. The product has no alerts worth a color.

### The two-accent rule (load-bearing — do not blur this)

- **Green `#2C5545` is the brand.** Wordmark, active tab underline, saved state.
- **Red `#D6472A` is the mark.** The rarity ordinal (`4TH EVER`) and the `saved` stamp.
  **Nothing else.** Red is never a button, a link, a border, a fill, or an error.
- They are **never adjacent**. Green says who you are; red says the one fact Pinterest
  structurally cannot show.

Two accents is a discipline problem, which is why the rule is written here. If you find
yourself reaching for red for a call to action, the answer is ink.

### Surface is lighter than ground, not darker

That single decision removes every drop shadow in the product — a lifted card is lit
paper, not a floating pane. Which removes the need for corner radius. Which removes the
need for icons to fight the photograph. **Each deletion makes the next one free.**

### Image grade (system-wide, not user-adjustable)

Every photo, on every surface: **+3 warmth, −6 saturation, 4% monochrome grain.**

This is load-bearing, not a filter. 100% of supply is amateur phone photos. The grade is
what makes a blown-out midday shot and a grainy 11pm shot sit on the same page as one
archive, instead of as one person's good phone and another person's bad one. It is the
only quality control available on user-generated imagery. Do not expose it as an option.

## Layout

**Approach:** grid-disciplined, photo-dominant. 2-column masonry.

### Quest list (the front door)

Three things, top to bottom:

1. **Chrome, one line, pinned.** `getgo` wordmark in green at left; `LONDON · 341 SIDEQUESTS`
   in a mono micro-label at right. **It no longer scrolls away** — with four swipeable pages
   beneath it, a header belonging to page one would slide out from under pages two to four.
   `you` moved out of the chrome and into the floating bottom nav (see the Decisions Log).
   `you` is a text link, **not an icon** (the quest list stays icon-free) and is auth-gated at
   intent — a stranger tapping it meets the auth sheet first, then lands on their log. The
   count moved to its own line below when `you` claimed the top-right; see the Decisions Log.
2. **Text tabs, not pills.** `what's new / popular / rarest / nearby`. Active gets a 2px
   green underline. Reads like the index at the back of a book, not a toolbar.
3. **2-column masonry.** Photos at native aspect ratio, gutter 11, page margin 14.
   Each tile: photo → caption → mono fact line.

Each tile's fact line is `<ORDINAL> · <POSTCODE> · <COST>`, with only the ordinal in red.

**The caption is not metadata — it carries the surprise.** "a man who has been going
since 1974" is the sell; the photograph alone is a room. Caption is set in full ink at
15/20, never muted, never truncated below two lines.

**Why the grid, and not one full-bleed quest per screen:** the caption does the selling,
and a grid lets you scan six caption/photo pairs at once. It is also the only layout in
which **rarity is comparable** — six tiles on screen, one reads `4TH EVER` and the rest
read `1,204TH`, and the eye finds it. One quest per screen destroys that comparison.

### Quest detail

- Photo full-bleed, 4:5, running under the status bar. Nothing floats on the image —
  back is a mono `← BACK` on bone below it.
- Title, Fraunces 30/32, ragged right.
- **The stamp block.** A `--surface` rectangle, 1px `--rule` border, split 2×2 by internal
  hairlines — the back of a ticket. Each cell is a mono micro-label over a Fraunces value:
  `EFFORT / NERVE / COST / RARITY`. Only the rarity value is red.
  **This block replaces every badge, chip, XP counter, level and progress ring in the
  product.** It is the same artifact whether or not the viewer has an account, so no
  gamified chrome ever has to be bolted on later.
- Caption, then byline in muted ink.
- **Reception is a sentence, not a widget:** "31 people said awesome. 4 said could be
  cooler." No hearts, no thumbs, no bar chart. Counts read as reportage in a sentence and
  as scoring in chips.
- Location: desaturated bone-tinted map crop, 3:1 strip, one red dot, zero map chrome.
- Sticky bottom bar, ink, 56px, **one verb: `save it`.** A stranger gets exactly one verb.

### Grid & radius

> **Revised 2026-11-07** (owner-approved, against a Pinterest screen recording). The original
> values are kept below each line so the reversal is one edit, not an excavation.

- Columns: 2 at all mobile widths. 3 at ≥720px, 4 at ≥1024px.
- Max content width: 1180px.
- Page margin in the grid **8** (was 14); gutter **8** (was 11), applied in *both* axes so the
  grid reads as one even mesh.
- Radius: **photos 16px** (was 0-2px), **stamp block 2px**, **in-body buttons 4px**,
  **floating chrome fully rounded** (bottom nav, the save/redo pair on quest detail, the
  circular back chip).
- **"Nothing is a pill" now applies to in-body controls only.** A pill that hovers *over*
  photographs reads as chrome and stays out of the way; a 4px rectangle in that position reads
  as a piece of the page that has come loose. Anything sitting *in* the page — the rating pair,
  the state-screen action — is still 4px.
- **The stamp block is explicitly exempt from the softening.** It is a ticket stub: hard
  corners, 1px rule, hairline-split 2×2. Rounding it would make it a card, and the whole point
  of the block is that it is not one.

The original rationale for hard corners — "corner radius on a photograph turns a print into a
sticker" — is a real cost, and it was paid knowingly: the owner asked for the Pinterest grid
specifically. What protects the *found evidence* direction is no longer the corner; it is the
image grade, the bone ground, the Fraunces/mono pairing, and the red rarity ordinal.

### Deleted on purpose

A **five-tab** bottom bar (four of five tabs are locked doors to a cold visitor; the
three-door floating nav that replaced it is on web too, because none of its doors is locked:
see the Decisions Log, 2026-12-05) · search field on the front door (a visitor who doesn't know what's in
there has nothing to search for, and it costs the top of the first two photographs) ·
sign-in prompt · avatars in the feed · timestamps as chips · share and repost counts ·
rating pills · XP counter · streak · level · progress ring · drop shadows · pill-shaped
filter chips · every icon in the first viewport.

**Icon count on the quest list: zero.**

## Spacing

- **Base unit:** 4px. **Density:** comfortable; spacious around photographs, tight inside
  the stamp block.
- **Scale:** 4 / 8 / 12 / 16 / 20 / 32 / 48 / 64.
- Page margin 20 (14 in the masonry, where the gutter carries the rhythm). Gutter 11-12.

## Motion

**Approach:** minimal-functional. The governing rule: **this is paper.** Nothing bounces,
nothing shimmers. Springs are banned everywhere except one place.

- **Scroll:** photos parallax at 94% of scroll speed inside their own mask. Scroll-linked,
  zero duration, free.
- **List → detail:** the tapped photograph is a shared element and expands to the detail
  header, 320ms `cubic-bezier(0.2, 0, 0, 1)`. Body text follows 60ms later, 8px rise,
  180ms. The photo never crossfades — it is the same object, moved.
- **Tabs / filters:** the tab row is a **swipeable pager** — the pages move with the finger and
  the underline is driven by the pager's scroll offset, so the mark tracks the drag continuously
  instead of snapping when the gesture ends. Tapping a label animates to that page over 200ms.
  The underline is a 1pt bar that is *translated and scaled*, never resized: the native animated
  driver supports transforms only. Only the current page and its immediate neighbours are
  mounted.
- **List → detail — the zoom.** The tapped photograph **flies out of the grid**: the tile hands
  over its on-screen rect, the sheet paints an overlay copy of the photo at that rect and
  transforms it onto the hero's final position in **~224ms** on the `cubic-bezier(0.2, 0, 0, 1)`
  curve, while a bone backdrop fades up underneath and the body copy follows in over the last
  65%. The photo never crossfades — it is the same object, moved, which is what DESIGN asked for
  all along; this is that transition, finally built.
  - The screen is a **`transparentModal`**, not an opaque sheet: the feed has to stay visible
    through the first half of the flight or the photo appears to grow out of nothing.
  - The overlay runs on **transforms only** (translate + uniform scale) so it is native-driven.
    Animating `left/top/width/height` would put a layout pass on the JS thread every frame.
  - The in-flow hero is held at `opacity: 0` — never `display: none` — for the duration, so the
    handover is a swap between two identically-placed images and nothing below it reflows.
  - **No origin rect (a deep link, or a tile that failed to measure) degrades to a plain fade.**
    The zoom is never load-bearing for showing the quest.
- **Detail → dismissal.** Drag the sheet down: it translates, scales to 0.86 and fades, and its
  corners round as it shrinks, so the feed comes back underneath. Past 140pt — or on a fast
  flick — it closes. Because `transparentModal` gives up the native sheet gesture, this is a
  `PanResponder`, and it only claims the gesture when the page is **already scrolled to its
  top** and the finger is moving clearly downward; otherwise the page scrolls or the carousel
  swipes.
- **Detail is a carousel.** Swiping sideways moves to the next quest **in the ordering you
  opened from** — the grid publishes its items, the sheet reads them. A cold deep link has no
  ordering and is a carousel of one, which is correct rather than degraded. Only the current
  page and its neighbours are mounted: each page runs its own quest fetch.
- Every route into a quest is anchored on the front door (`unstable_settings.initialRouteName`),
  so a cold deep link is a sheet too, and `back` always lands somewhere real.
- **Loading:** no spinners, no skeleton shimmer. A bone rectangle at the photo's aspect
  ratio with one line of muted mono: `developing…`.
- **Save — the entire delight budget, 140ms.** The button does not animate. A vermilion
  `SAVED · 12 AUG` stamp lands on the stamp block, rotated, scaling 1.06 → 1.00, opacity
  0 → 1, ease-out with a 20ms overshoot, plus one haptic tap. **It lands crooked and stays
  crooked**, at a seeded angle between −6° and +6° unique to each quest, so a full save
  list looks like a real stack of stamped tickets, no two aligned. That is the screenshot.
- **Budget:** page transitions ≤ 320ms, micro-interactions ≤ 180ms, nothing exceeds 400ms.
- **Must never move:** the masonry after paint. No reflow once tiles have laid out.

## Voice

Lowercase, playful, blunt-but-kind. "what's new", "could be cooler", "save it",
"developing…", "taking the scenic route!". Sentence case never; title case never.
Rarity is stated as fact, never as praise: `4TH EVER`, not "super rare!".

## Shell States

The states that aren't a screen: loading, nothing-here, not-found, broken, offline, and
getting back. They are specified once, here, and built once, in `components/shell/`. A
screen that hand-rolls its own loading or error state is a bug — the whole point of this
section is that no screen has to decide.

Implementation contracts (props, files, tests) live in `SHELL_SPEC.md`. This section is
the design half: what the user sees and why.

### The state screen, in order

Every full-page state — not-found, load-failed, crashed — is the same five slots in the
same order. Same furniture, different verb.

```
  ← BACK                          mono 12/.08em, ink, on bone, 44pt hit area
  ─────────────────────────────
  STAMP LABEL                     mono 10/.12em uppercase — what happened
  Title in Fraunces               30/32, ragged-left — what it means, in voice
  Body, muted                     Schibsted 14/20 — why, or what to do
  [ primary action ]              ink button, radius 4 — the one way out
  escape                          mono underline, optional — the second way out
```

**Ragged-left, not centered.** Nothing else in this product is centered — the masonry, the
caption, the stamp block and the quest title are all left-aligned, and `Layout → Quest
detail` sets the title ragged right. A centered display serif is the reflex on a message
screen and it reads as a different designer. Text column caps at 34ch.

If a state can only carry three slots, they are **stamp, title, primary action**. The body
line is the first thing to cut.

### Loading — placeholder, never shimmer

`Motion` bans spinners and skeleton shimmer, and it also says the masonry must never move
after paint. Those two rules are the same rule: **reserve the geometry, animate nothing.**

- Bone `#E9E2D5` rectangles at the content's true aspect ratio. Zero animation, zero
  gradient, zero sweep. A placeholder that moves is a shimmer wearing a different name.
- One line of muted mono beneath: `developing…`.
- **The stamp block draws its own frame immediately** — the rules and the four
  `EFFORT / NERVE / COST / RARITY` labels are static, so only the four values are
  placeheld. The page arrives as a ticket with the ink not yet dry.
- **Minimum display 300ms once shown.** A placeholder that flashes for 80ms on a fast
  connection reads as a glitch, not as loading. Don't show one at all below 150ms.
- Placeholders are hidden from the accessibility tree. A screen reader user hears the
  loading announcement, not nine empty views.

### Copy — one word, one state

`developing…` means **loading**, and only loading. The darkroom metaphor is about something
that is in fact developing; an archive that is permanently bare is not.

| State | Copy |
|---|---|
| Loading | `developing…` |
| Empty (list) | `nothing here yet` / "no sidequests in this corner of london. yet." |
| Not found | `no such quest` / "this one isn't in the archive" |
| Load failed | `didn't load` / "taking the scenic route" |
| Crashed | `something broke` / "that's on us" |
| Offline | `no connection` |

### Back — one control, everywhere

Headers are off globally (`app/_layout.tsx`), so `← BACK` is the only way back that exists.
It is one component, on every non-root screen, on both platforms.

- Mono 12/.08em in full ink, on bone, below the photograph. **Never floating on an image** —
  nothing floats on a photograph in this product.
- 44pt minimum hit area, from an explicit hit slop, not from the glyph.
- **With no history — a TikTok deep link straight into a quest — it goes to the front
  door, not nowhere.** This is the common case, not the edge case.
- Web keeps it too. Browser-back is not an in-page affordance, and the funnel surface is
  the one that can least afford a dead end.

### Three failures, three verbs

They share the component and differ in the only thing that matters — what the user should
do next. Collapsing them is how a network blip ends up telling someone a quest was deleted.

| | Not found | Load failed | Crashed |
|---|---|---|---|
| **Cause** | the thing is gone | the network flaked | our code threw |
| **Primary** | `browse london` | `try again` | `back to london` |
| **Escape** | — | `browse london` | — |
| **Retry helps?** | no | yes | no |

`--error #8A3B2E` appears on the **mono stamp label only**. Never on the button, never as a
border, never as a fill. The title carries the meaning in words, so error state never
depends on a 10px label being noticed. Green and red are still spoken for.

### Offline — never blank what already loaded

The audience is outdoors in London on mobile data. Losing signal mid-scroll must not
replace loaded content with an error screen.

- One brick strip, full width, mono 10/.12em uppercase, `no connection`, at the very top.
- Content stays exactly where it was. Self-dismisses when connection returns.
- **Rule, not a component detail: a failed refresh never destroys good content.** Failure
  is additive — a banner or an inline row, never a replacement.

### Action failures stay where the action was

A save that fails surfaces inline, next to the thing that failed, with retry attached. Not
a toast — a toast steals the corner and leaves before it's read, and the whole delight
budget in this product is the save. The page does not navigate away from what you were
doing.

### Accessibility floor

Measured, not assumed:

- `--ink-muted` on `--ground` is **5.00:1**; `--error` on `--ground` is **6.62:1**. Both
  clear AA. The shell leans on muted ink for most of its copy, so this is load-bearing.
- Touch targets 44pt minimum, everywhere, including `← BACK` and the tabs.
- State screens announce as live regions; loading→loaded transitions are announced.
- **`prefers-reduced-motion` is honored once, in the shell, for everything** — the shared-
  element photo transition, the underline slide, and the save stamp's overshoot and haptic.
- Visible focus on web. The mobile-web funnel is the accessibility surface that gets audited.

### Responsive

State screens are not exempt from the breakpoints. Text column 34ch, block left-aligned
within the content column, top-aligned rather than vertically centered above 720px — a
34ch paragraph floating in the middle of a 1180px viewport is not a design.

### Deleted on purpose

Spinners · skeleton shimmer · toasts · a generic "Something went wrong." · modal error
dialogs · full-page blanking on refresh failure · retry buttons on errors that retrying
cannot fix.

## Decisions Log

| Date | Decision | Rationale |
|---|---|---|
| 2026-11-07 | Quest detail opens with a **shared-element zoom** from the tapped tile, and is a **horizontal carousel** of the list it was opened from | Both specified by the owner from a second Pinterest recording. The zoom is the transition `Motion → List → detail` has described since the first version of this file ("the tapped photograph is a shared element… the photo never crossfades — it is the same object, moved"); it was simply never built. The carousel is new: it makes the sheet a way to *browse* rather than a dead end you must back out of, which suits a list whose whole job is comparison |
| 2026-11-07 | The sheet became a `transparentModal` and rebuilt drag-to-dismiss by hand | An opaque sheet hides the feed, so the photograph appears to grow out of nothing instead of lifting off the grid — which is the entire read of the reference. The cost is the native dismiss gesture, so it is reimplemented with a `PanResponder` that only engages from the top of the page |
| 2026-11-07 | Adopted Pinterest's **geometry and interaction**; kept GetGo's palette and type | Owner request, with a screen recording as the reference. What was taken: 16px photo corners, an 8pt gutter in both axes, a swipeable tab pager with a finger-tracking underline, a floating three-chip nav, quest detail as a drag-down page sheet with a circular back chip on the photo, and the save/redo pair as pills directly under the hero. What was explicitly **not** taken: the dark ground, the type, the icon set, and red-as-a-button. The two-accent rule is untouched — `save it` is ink, because red is still the rarity mark and nothing else |
| 2026-11-07 | `← BACK` is replaced by a floating circular chip **on quest detail only** | Directly requested. "Nothing floats on a photograph" existed so a glyph would never depend on whatever was underneath it; a 55%-ink circular chip solves that problem on its own terms. Every other screen keeps the mono `← BACK` on bone |
| 2026-11-07 | The sticky `save it` bar became an action row under the hero | The reference puts the actions immediately below the photograph, where they are above the fold on open — so the one verb a stranger gets is still never scrolled past, which was the only job the sticky bar had |
| 2026-12-05 | The three-door floating nav (`home` · `post` · `you`) ships **on web too** | DESIGN deleted the bottom bar on web because "four of five tabs are locked doors to a cold visitor." That reason doesn't apply to this nav: `post` opens compose for anyone and `you` meets the auth sheet at intent, so no door is locked. Hiding it on web would also remove web's only way to post (it replaced the pinned "post a sidequest" pill that web had on `main`). Owner decision, `/design-review` D2, which found the code and this file disagreeing |
| 2026-11-07 | The native bottom nav carries three doors: `home` · `post` · `you` | Consolidates the pinned "post a sidequest" pill and the front door's `you` text link into the reference's floating-chip placement. Originally web-exempt, reversed 2026-12-05 (above); still label-only so the quest list stays icon-free, and none of the three is a locked door — `post` and `you` meet the auth sheet at the moment of intent |
| 2026-10-09 | Front-door chrome is two lines; `you` takes the top-right and the count drops to line two | The account door (`/you`, added with self-profile/settings) needs a home, and logo-left/account-right is the web convention — which displaced `LONDON · N SIDEQUESTS` from the single chrome line. Blessing the two-line chrome beats fighting the convention to keep one line. `you` is a text link (no icon — the quest list stays icon-free), auth-gated at intent. Flagged and resolved in `/design-review` (report-only), 2026-10-09 |
| 2026-12-18 | XP stays hidden; it accrues in the ledger until a later reveal | Owner decision. With few users a visible XP counter says "you are at zero". Hiding it changes nothing in data: the reveal will show actual accumulated XP and the computed level. The rules against XP chrome stand until that reveal is designed |
| 2026-08-20 | Added `effort`/`nerve` (1..3 tiers) + `cost_pence` to `quest_templates` for the stamp block | The stamp block "replaces every badge, chip, XP counter" and is the core of quest detail — it can't ship rarity-only without three empty cells. Migration `009`, populated from the curated seed; nullable so a redo-minted template shows `—`. Reversible in one migration if the scale changes |
| 2026-08-18 | Loading is a static layout placeholder, never a shimmer | "No skeleton shimmer" and "the masonry must never move after paint" are the same rule — reserving geometry is the only way to avoid reflow, and animating it is the only part that was ever banned |
| 2026-08-18 | `developing…` belongs to loading; empty gets its own copy | Both states shared the word (`app/index.tsx` used it for empty), leaving a cold visitor unable to tell "fetching" from "genuinely bare" — the two states needing opposite reactions |
| 2026-08-18 | One `← BACK`, every non-root screen, both platforms | Headers are off globally, so native had no visible way back at all; deep-linked TikTok arrivals have no history, so it falls back to the front door |
| 2026-08-18 | Three error states from one component, not one generic screen | A single screen makes every network blip read as "this quest was deleted" — the user doesn't retry, and the save is lost at the exact gate being measured |
| 2026-08-18 | State screens ragged-left, not centered | Centered display serif is the message-screen reflex; nothing else in the product is centered, and it doesn't scale past 720px |
| 2026-08-18 | Offline banner in the baseline; failure never blanks loaded content | Users are outdoors on mobile data; "don't destroy good content on a failed refresh" is architectural and can't be retrofitted cheaply |
| 2026-08-13 | Initial design system created | /design-consultation, after competitive research (Beli, Letterboxd, Polarsteps, Atlas Obscura, thesidequest.world) and an independent outside design voice |
| 2026-08-13 | Warm bone ground, not dark | Competitor owns `#0A0A0A` + acid yellow at 50k users; bone also color-corrects amateur photos for free and signals "document" rather than "app" |
| 2026-08-13 | Fraunces + Schibsted Grotesk + Martian Mono | Two independent voices picked Fraunces cold; Schibsted avoids the competitor's DM Sans; mono scoped to facts only so it doesn't read as telemetry |
| 2026-08-13 | Kept the 2-column masonry (reversed an earlier proposal to go one-quest-per-screen) | The caption carries the surprise, not the photo alone, and rarity is only comparable at grid density. Also the product's own framing is "Pinterest for sidequests" |
| 2026-08-13 | Green for brand, red for the mark | Green alone stops functioning as a "look here" mark at tile scale; red alone discards the mockups' identity. The two colors were competing for what turned out to be two slots |
| 2026-08-13 | No dark mode at launch | First client is a cold web landing; one ground done properly |
| 2026-08-13 | Stamp block replaces all badges/XP chrome | Same artifact logged-out and logged-in, so gamification never has to be bolted on later; inverts "you are at zero" into "almost nobody has done this" |

## Open

- The image grade needs validating against real London phone photos — it was approved
  against placeholder photography.
- The `rarest` tab is new here and isn't in the eng plan's v1 scope. Confirm before building.
