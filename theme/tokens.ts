/**
 * Design tokens — the single source of truth for GetGo's visual system.
 * Values come straight from DESIGN.md. Read that file before changing anything here;
 * the rationale for each choice lives there. These are decisions, not defaults.
 */

// Color — warm light, single ground. No dark mode at launch.
export const color = {
  ground: '#F3EEE4', // bone. the page.
  surface: '#FFFDF8', // card stock. stamp blocks and sheets.
  ink: '#17150F', // warm near-black. all primary type, rules, action bar.
  inkMuted: '#6B6558', // captions, metadata, inactive tabs.
  rule: '#DCD4C4', // 1px hairlines and borders.
  brand: '#2C5545', // forest green. IDENTITY ONLY.
  mark: '#D6472A', // stamp red. RARITY ONLY — never a button/link/border/fill/error.
  saved: '#2A3CC7', // biro blue. saved state (native app).
  error: '#8A3B2E', // brick. never pure red — red is spoken for.
} as const;

// Spacing — base unit 4px.
export const space = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 32,
  xxxl: 48,
  huge: 64,
} as const;

/**
 * Layout.
 *
 * ⚠️ The grid geometry here is a DELIBERATE, user-approved departure from DESIGN.md
 * ("Grid & radius": photos 0-2px, "Nothing is a pill", gutter 11, margin 14). The owner asked
 * for Pinterest's layout mechanics explicitly, with a screen recording as the reference. What
 * was adopted is Pinterest's *geometry and interaction* — soft photo corners, a tight gutter
 * that lets the photographs carry the page, pill-shaped floating controls. What was NOT adopted
 * is its palette or type: GetGo stays bone-on-ink with Fraunces/Schibsted/Martian Mono, and the
 * two-accent rule (green = identity, red = rarity) is untouched. See DESIGN.md → Decisions Log.
 */
export const layout = {
  pageMargin: 20,
  masonryMargin: 8, // was 14 — Pinterest lets the photos run closer to the edge
  gutter: 8, // was 11
  maxContentWidth: 1180,
  radiusPhoto: 16, // was 2 — the single most recognisable Pinterest cue
  radiusStamp: 2, // the ticket stub stays a ticket stub — hard corners, 1px rule
  radiusButton: 4, // in-body buttons keep the printed-card feel
  radiusPill: 999, // floating chrome only: bottom nav, save/visit, circular back
  radiusSheet: 20, // the quest sheet's top corners when it sits over the feed
} as const;

/**
 * Motion. DESIGN.md's budget still governs (page ≤320ms, micro ≤180ms, nothing over 400ms) —
 * these are the named durations the Pinterest-style surfaces share so they stay in step.
 */
export const motion = {
  tabUnderline: 200, // the underline slides; the grid under it hard-cuts
  page: 320,
  micro: 180,
  easing: [0.2, 0, 0, 1] as const, // DESIGN.md → Motion, list→detail curve
} as const;

/**
 * Typeface families. Loaded from @expo-google-fonts in app/_layout.tsx (useFonts) with the
 * splash held until they're ready — before that the whole app fell back to system SF and lost
 * its identity, most visibly the mono fact-lines. Each family name is weight-specific (that's
 * the reliable RN pattern — the family encodes the weight, so we never set fontWeight and never
 * get iOS synthetic bolding). The three roles each have exactly one job:
 *   display — Fraunces      (wordmark, quest titles, stamp values)
 *   text    — Schibsted     (body, captions)
 *   mono    — Martian Mono  (STAMPED FACTS ONLY — counts, postcodes, cost, tabs)
 * The keys registered in useFonts MUST match these strings exactly.
 */
export const font = {
  display: 'Fraunces_400Regular',
  displayMedium: 'Fraunces_500Medium',
  text: 'SchibstedGrotesk_400Regular',
  textSemibold: 'SchibstedGrotesk_600SemiBold',
  mono: 'MartianMono_500Medium',
} as const;

/**
 * System-wide image grade (DESIGN.md → Image grade): "+3 warmth, −6 saturation, 4% monochrome
 * grain" on every photo, every surface. It's the only quality control on 100%-amateur UGC — it
 * makes a blown-out midday shot and a grainy 11pm shot read as one archive. Applied by
 * <GradedImage>, never per-call and never user-adjustable. Values live HERE (one tuning point):
 * DESIGN flags them approved against placeholder photography and needing revalidation against
 * real London phone photos, so expect to nudge these once real supply exists.
 *
 * All three layers ship: warmth + desaturation are the load-bearing colour correction, grain is
 * the texture pass (a tiled grayscale noise, assets/noise.png — regenerate with scripts/gen-noise.mjs).
 */
export const grade = {
  saturate: 0.94, // −6% saturation, via the RN `filter` style
  warmth: 'rgba(255, 168, 92, 0.05)', // +3 warmth: a faint amber overlay (filters have no temperature)
  grain: 0.04, // 4% monochrome grain: opacity of the tiled noise overlay
} as const;

// Type scale (mobile, 390pt). role -> style fragment. Weight lives in the family name, so no
// fontWeight here (setting it alongside a single-weight custom family risks a faux-bold).
export const type = {
  heroTitle: { fontFamily: font.display, fontSize: 40, lineHeight: 40, letterSpacing: -0.8 },
  detailTitle: { fontFamily: font.display, fontSize: 30, lineHeight: 32, letterSpacing: -0.45 },
  listTitle: { fontFamily: font.displayMedium, fontSize: 20, lineHeight: 23, letterSpacing: -0.2 },
  stampValue: { fontFamily: font.displayMedium, fontSize: 22, lineHeight: 22, letterSpacing: -0.22 },
  wordmark: { fontFamily: font.display, fontSize: 22, lineHeight: 26, letterSpacing: -0.22 },
  body: { fontFamily: font.text, fontSize: 16, lineHeight: 24 },
  tileCaption: { fontFamily: font.text, fontSize: 15, lineHeight: 20 },
  secondary: { fontFamily: font.text, fontSize: 14, lineHeight: 20, letterSpacing: 0.07 },
  buttonLabel: { fontFamily: font.textSemibold, fontSize: 15, lineHeight: 15, letterSpacing: 0.15 },
  // The front-door tab rail. Set in the TEXT face, not mono: these labels are now large and
  // sentence-like ("what's new"), and Martian Mono is reserved for stamped facts (CLAUDE.md).
  // Mono at 17px would read as a headline, which is exactly the telemetry look the rule exists
  // to prevent. The mono micro-labels on the tiles still carry the facts.
  tabLabel: { fontFamily: font.textSemibold, fontSize: 17, lineHeight: 22, letterSpacing: -0.1 },
  // Tile caption under a Pinterest-style photo: one or two lines, tighter than body.
  tileTitle: { fontFamily: font.textSemibold, fontSize: 14, lineHeight: 18, letterSpacing: -0.05 },
  dataLine: { fontFamily: font.mono, fontSize: 12, lineHeight: 12, letterSpacing: 0.96 },
  microLabel: { fontFamily: font.mono, fontSize: 10, lineHeight: 12, letterSpacing: 1.2 },
} as const;
