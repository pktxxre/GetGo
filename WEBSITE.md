# GetGo website — privacy + support pages (built locally 2026-12-27, NOT published)

Owner direction 2026-12-27. **Do not create, push or publish anything until the owner says go.**
A later session executes this. Publishing is outward-facing: the pages become public.

## Why

App Store Connect needs a public **Privacy Policy URL** and **Support URL** before external
(public) TestFlight testing and App Store review. No custom domain exists, so GitHub Pages hosts
them for free. No EAS build is involved.

## Decisions (owner, 2026-12-27)

- **Two pages only:** privacy and support. No landing page.
- **Look:** matches the app's typography and identity, but in GetGo's original **light** palette
  (pre-TF3), not the app's dark mode.
- **Support email:** `atloexo@gmail.com` (same as `lib/support.ts`).
- **Operator named as:** "GetGo" (no personal name).
- **Privacy text:** copied from the in-app `app/privacy.tsx`, updated to be current.
- **Executor:** Claude, in a later session, once the owner says go.

### Address — option A (owner confirmed 2026-12-27)

Option C (`pktxxre.github.io/privacy`) needs the repo `pktxxre/pktxxre.github.io`, which already
exists and is the owner's personal website (Vite/React, "Alex's Personal Website"). Do not touch
it. A new repo named `getgo` is also impossible: GitHub names are case-insensitive and the app
repo is `pktxxre/GetGo`. **Owner chose A:**

- **A (chosen): a `site/` folder in the app repo `pktxxre/GetGo`**, published by GitHub Pages →
  `https://pktxxre.github.io/GetGo/privacy/` and `https://pktxxre.github.io/GetGo/support/`.
  Keeps the policy next to the code it must match, so both change in the same commit.
- (Not chosen: a separate `pktxxre/getgo-site` repo.)

Both move to a real domain later without changing content (only the App Store Connect URLs).

## What to build

Plain static HTML + one CSS file. No framework, no build step, no JavaScript, no cookies, no
analytics, no third-party requests (the policy promises no third-party analytics — so **self-host
the fonts**; do not link Google Fonts, which would send visitors' IPs to Google).

```
site/
  .nojekyll                  # serve files as-is
  index.html                 # tiny page: getgo wordmark + links to privacy and support (avoids a 404)
  privacy/index.html
  support/index.html
  styles.css
  fonts/                     # copied from node_modules/@expo-google-fonts/*
    Fraunces_400Regular.ttf
    SchibstedGrotesk_400Regular.ttf
    SchibstedGrotesk_600SemiBold.ttf
    MartianMono_500Medium.ttf
  favicon.png                # assets/favicon.png
```

(`index.html` is a minimal stub so the bare address isn't a 404; it is not a landing page.)

### Look (light palette, from `theme/tokens.ts` before the TF3 dark switch)

| Role | Hex | Use |
|---|---|---|
| ground | `#F3EEE4` | page background (bone) |
| surface | `#FFFDF8` | optional card behind sections |
| ink | `#17150F` | all body text, links |
| inkMuted | `#6B6558` | secondary text, section labels |
| rule | `#DCD4C4` | 1px dividers |
| brand | `#2C5545` | the **getgo** wordmark only (identity only) |

Never use red (`#D6472A` is the rarity mark only). Type, mirroring DESIGN.md:
- Wordmark `getgo`: Fraunces 400, brand green, ~28px, top-left, links to `index.html`.
- Page title (`privacy`, `support`): Fraunces 400, ~40px, ink.
- Body: Schibsted Grotesk 400, 17px/1.5, ink; bold via 600.
- Section labels (WHAT WE COLLECT…): Martian Mono 500, 11px, uppercase, letter-spacing 0.12em,
  inkMuted. Mono only for labels/dates, never prose.
- Reading width max 680px, 20px side margins, generous vertical gaps, 1px rule between sections.
- Lowercase, blunt-but-kind voice, same as the app. Visible focus outline in ink for links.
- Must read well on a phone (Apple reviewers open it on iPhone) and pass basic contrast.

## Page content

### privacy/

Source of truth: the `COLLECTED` list and sections in `app/privacy.tsx` **at execution time**.
Re-read it first; copy its wording, then apply these updates:

- Name the operator: "GetGo" (e.g. "this policy covers the GetGo app, run by GetGo").
- Add **last updated: <date>** (Martian Mono label).
- Confirm against current behavior: all published posts are public (051); account privacy hides
  name/profile/saved; named collections and drafts stay private; comments are visible to anyone
  who can see the post; avatars/display name/bio follow profile privacy; push token only if
  notifications are allowed (sent via Expo + Apple/Google); approximate location only when added
  or for nearby; anonymous visitor id; email for sign-in, never shown.
- Keep: where data lives (Supabase as processor; Expo for notification delivery), no selling,
  no ad networks, no cross-app tracking, kept post attempts on device, account deletion in
  settings (what stays and why), post removal, photo-link limitation, age 13+, contact.
- Add a short **this website** section: no cookies or analytics; hosted by GitHub Pages, which
  may log visitors' IP addresses for security.
- Contact: `mailto:atloexo@gmail.com`.
- If anything in the app's privacy screen is out of date, fix `app/privacy.tsx` in the same
  commit so both say the same thing.

### support/

- One line on what GetGo is ("a diary of real sidequests people went on, london first").
- **contact:** `atloexo@gmail.com` — "we usually reply within a couple of days" (owner confirmed).
- Short how-tos, matching the app's real paths at execution time: sign in / reset your password
  (login → forgot password); edit or remove a post (post "…"); report a post or comment; block
  someone (… on their profile or comment) and unblock (settings → blocked accounts); delete your
  account (settings → delete account); ask for a copy or deletion of your data (email).
- Link to the community guidelines content? The guidelines live in the app (`app/guidelines.tsx`);
  summarize "zero tolerance for objectionable content; reports reviewed within 24 hours" here.
- Link back to privacy.

## Steps (later session, after owner says go)

1. Decisions are settled (option A, reply-time wording). Only the owner's "go" is needed.
2. Re-read `app/privacy.tsx`, `app/guidelines.tsx`, `lib/support.ts`; write the files above.
3. Preview locally: `npx serve site` (or `python3 -m http.server -d site`), check phone + desktop
   widths with Playwright screenshots; check every link and the mailto.
4. Commit on a branch and get owner approval of the screenshots before publishing.
5. Publish (outward-facing — owner must have said go):
   - Option A: add `.github/workflows/pages.yml` using `actions/upload-pages-artifact` with
     `path: site` + `actions/deploy-pages`, and enable Pages with source "GitHub Actions"
     (`gh api -X POST repos/pktxxre/GetGo/pages -f build_type=workflow`). Merge to `main`.
6. Verify live: `curl -sI` each URL returns 200 over HTTPS; open on a phone-size viewport.
7. Update App Store Connect (owner or Claude via the ASC API key in `eas.json`): Privacy Policy
   URL and Support URL. Record both URLs in `TESTFLIGHT.md` (App Privacy section) and
   `HANDOFF_NEXT.md`.
8. Going forward: any change to data collection updates `app/privacy.tsx`, `site/privacy/`,
   and the App Privacy answers in `TESTFLIGHT.md` in the same commit.

## Status — 2026-12-27

Built in `site/` (index stub, privacy, support, styles, self-hosted fonts, favicon from the new
icon) and `.github/workflows/pages.yml` (uploads only `site/`). `/site/` added to `.easignore`.
Previewed under `/GetGo/` at 390px and 1280px: all fonts local, zero external requests, zero
failed requests. Screenshots: `.context/site-{mobile,desktop}-{home,privacy,support}.png`.
**Not committed, pushed or enabled.** Remaining: owner approves screenshots → commit `site/` +
workflow to `main` → `gh api -X POST repos/pktxxre/GetGo/pages -f build_type=workflow` → verify
URLs → set Privacy Policy/Support URLs in App Store Connect → record in TESTFLIGHT.md.
