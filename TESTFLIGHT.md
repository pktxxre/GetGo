# TestFlight → App Store runbook

The shortest honest path from this repo to a build on a tester's phone, then to the store.
Written to be executed top to bottom. `CLAUDE.md` is the *why* of the product; this file is
the *how* of shipping it.

**2026-12-18 auth/profile QA update:** successful-code/profile-read failures now offer profile-
only retry, not a bad-code message or replay of a consumed code. **514 unit tests / 68 suites**,
clean TypeScript, **12 production-export browser checks** and complete first-time/returning
native recovery passed. Same native actor used two real codes, one verification each, one
initial handle claim and no returning claim; all three attempts' fixtures audited absent.
This fixes recovery/classification, not the unestablished cause of prior intermittent 401s.
Cold unfinished-profile resume remains separate. No EAS binary, upload, hosted write or device
certification. See `AUTH_SESSION.md` and `NATIVE_QA.md`.

**2026-12-18 report QA update:** report forms now coalesce pending sends, isolate post/reporter
state and keep native note/send reachable with the keyboard. **501 unit tests / 67 suites**,
clean TypeScript, **4 fresh-export browser checks** and the complete native before/after-commit
report matrix passed. Retries/duplicates preserve original reports and source history; all five
native attempts' fixtures audited absent. A separate intermittent post-OTP/profile-read error
remains recorded in `HANDOFF_NEXT.md`; report changes do not claim to fix it. No EAS binary,
TestFlight upload, hosted write or physical-device certification. See `REPORTS.md`/`NATIVE_QA.md`.

**2026-12-18 QA update:** optional compose location now requests a fresh browser fix and
skips blank area labels when falling back. **498 unit tests / 67 suites**, clean TypeScript,
**4 production-export browser location checks** and native denied/granted/cleared private posts
passed. Native stored real simulated coordinates/Southwark on grant and null location after
denial/clear; one post/photo/50 XP per case. Fixture cleanup independently audited. This is
local code/QA, not an EAS binary, TestFlight upload, hosted write or physical-device certification.
See `NATIVE_QA.md`.

**2026-12-17 QA update:** Nearby's network-error retry now retains the chosen location;
only explicit location update reanchors it. Real native denial/opt-in, moved-device retry,
quest return, update and cold signed-out home passed. Fresh checks: **488 unit tests / 66
suites**, clean TypeScript, **4 production-export Nearby browser checks**. Both native attempts'
exact fixture cleanup audited clean. No EAS binary, TestFlight upload, hosted write or deployment;
physical-device/Android/performance checks remain separate. See `NATIVE_QA.md`.

**2026-12-16 QA update:** native author post removal now passes public/after-commit and
private/before-commit HTTP-fault scenarios, including cancel, exact retry, retained history/
media and owner/anonymous cold links. Fixed misleading cancellation after an uncertain reply.
Fresh checks: **486 unit tests / 66 suites**, clean TypeScript and **4 production-export browser
removal checks**. All six native attempts' fixtures audited clean. This remains local code/QA,
not an EAS binary, TestFlight upload, hosted migration or deployment. See `NATIVE_QA.md`.

**2026-12-15 QA update:** the native profile/settings/blocked-manager lifecycle now passes,
including before/after unblock HTTP faults, preference retry, pagination and signed-out cold
links. Fresh checks: 47 focused unit tests and clean TypeScript. The previous upload-recovery
slice also finished (2026-12-14: 485 full-suite unit tests, 16 browser checks, complete native
matrix). See `NATIVE_QA.md` for exact scope and artifacts. These are local code/QA results:
no EAS binary, TestFlight upload, hosted migration or deployment was created by these passes.

**2026-12-06 QA update:** native iOS Simulator gestures, email-code/handle onboarding and real
HEIC/PNG library uploads have now been exercised. Two found bugs (cold `/you` dropping the
handle step, compose's keyboard covering the action) are fixed. Current checks: 289 Jest tests,
18 production-export browser checks, TypeScript clean, native gesture runner passing. See
`NATIVE_QA.md`; physical camera/offline/device-performance and hosted SMTP checks remain open.
This did not create an EAS build, upload a binary, apply hosted migrations or deploy a site.

**Everything in "Already done" is in the repo. Everything in "Blocked on you" needs an
account, a password or a credit card that only the owner has — those are the critical path,
and two of them have multi-hour-to-multi-day lead times. Start them before writing any more
code.**

---

## 0. Already done (this repo is build-ready)

- `eas.json` — `development` / `simulator` / `preview` / `production` profiles + an iOS
  `submit` profile. `appVersionSource: remote` with `autoIncrement` on `production`, so the
  build number is EAS's problem and "this build number has already been used" can't happen.
- `app.json`
  - `ios.bundleIdentifier` = `com.getgosidequesting.app`, `version` = `1.0.0`. **`com.getgo.app` was unavailable** — another developer holds it — so the App ID registered on 2026-12-16 is `com.getgosidequesting.app`. Android `package` matches it.
  - `ITSAppUsesNonExemptEncryption: false` — **this is the export-compliance question**, now
    answered in the binary. Without it App Store Connect asks it on every single upload and
    the build sits in "Missing Compliance" until someone clicks through.
  - `privacyManifests` — the four required-reason API declarations (UserDefaults `CA92.1`,
    FileTimestamp `C617.1`, DiskSpace `E174.1`, SystemBootTime `35F9.1`) that React Native +
    AsyncStorage trip. Missing these gets an automated `ITMS-91053` warning email on upload.
  - `supportsTablet: false` — **deliberate**. Supporting iPad means Apple requires a separate
    set of iPad screenshots and a reviewer who tries the layout on one. London-only phone app
    at launch; turn it on when there's a reason.
  - splash configured on bone `#F3EEE4` so launch doesn't flash white into a bone app.
  - `newArchEnabled` removed — not a valid key in SDK 57 (new architecture is the default) and
    it failed config-schema validation.
- `.easignore` — keeps `supabase/`, `dist/`, `.context/`, `__tests__/` and `.env` out of the
  build upload. **`.easignore` replaces `.gitignore` for EAS**, which is why `.env` and
  `node_modules` are re-stated in it.
- `app/privacy.tsx` — the privacy policy, as a **route**, so `expo export -p web` publishes it
  at `/privacy`. App Store Connect will not take an app record without a publicly reachable
  privacy policy URL; this is that URL. Linked from settings, next to the guidelines.
- Dependency hygiene (`npx expo-doctor` → **18/18**, was 14/18). Three of those failures would
  have surfaced as a broken native build, not a warning:
  - `react-native-safe-area-context`, `expo-constants` and `expo-linking` were **used in code
    but never declared** — they worked only by hoisting. Native autolinking reads
    `package.json`, so a real build would have shipped without them.
  - every `expo-*` package was behind SDK 57's expected patch version; now aligned.
  - `react-test-renderer` was floating to 19.3.1, which demands React ≥19.3.1 while SDK 57
    pins React 19.2.3 — now pinned exact. (This is why the lockfile was regenerated.)
  - `@types/jest` stays on 30 via `expo.install.exclude`; the SDK wants 29 and it's types-only.
- npm scripts: `build:ios`, `build:ios:sim`, `submit:ios`, `testflight`, `doctor`.

Verified after all of the above: `tsc` clean · Jest **175** passing · web export **10 routes**
(including `/privacy`) · `expo-doctor` 18/18.

---

## 1. Blocked on you — start these now, in this order

1. ~~**Apple Developer Program.**~~ **Done** — owner confirmed membership 2026-11-08. The
   Apple ID with it is what `eas build` signs in as.
2. ~~**The hosted Supabase project has no schema.**~~ **Done — it was already done.** Checked
   on 2026-11-08: the CLI is logged in, the project is **linked**, and **all 26 migrations are
   applied** (`supabase migration list --remote` matches local 001→026), the `photos` storage
   bucket exists, and `public.users` is populated by the signup trigger. The earlier claim of
   "0 of 26" in this file came from a stale `.env` comment, not from the project. Nothing is
   needed from you here. To point the app at it, swap the two commented lines at the bottom of
   `.env`.
3. **The launch feed needs real content.** The owner chose curated quests linked to **real
   completed-quest posts/photos**, not an editorial suggestions feed or copied dev fixtures.
   The D15 validator/importer is implemented (`content/README.md`); `content/quests.json` is
   intentionally empty until verified source-post IDs and metadata are supplied. Do not push
   `supabase/seed.sql` as the launch catalog or manufacture authors/completions.
4. **Custom SMTP — and it is not just a rate limit.** This is now the only thing standing
   between you and real sign-ins on the hosted project. Two separate walls:
   - Supabase's built-in email service is rate limited to ~2/hour and is not intended for end
     users, so ten testers would be handed codes that never arrive.
   - **Worse: the free tier's default provider refuses custom email templates** — a
     `config push` of them returns `400: Email template modification is not available for free
     tier projects using the default email provider`. The default template contains
     `{{ .ConfirmationURL }}` and **no token at all**, so there is no 6-digit code in the email
     for the app's code field to accept. Code-based sign-in therefore cannot work on hosted
     until SMTP exists — the two code templates in `supabase/templates/` are already written
     and waiting.

   Fix (free, ~15 min): configure SMTP under Authentication → Emails (Resend, Postmark, SES, or
   SendGrid's single-sender verification if you don't want to verify a domain yet). Then delete
   the two `[remotes.production.auth.email.template.*]` pins at the bottom of
   `supabase/config.toml` and run `supabase config push` — the real templates install and the
   whole flow works end to end.

   **Until then:** `npm run otp -- <email>` mints a code directly from the Auth admin API. It
   creates the account if it doesn't exist and sends no email, so you can sign in on hosted
   today. It is a dev tool, not a tester-facing one — it needs the CLI's service key.
5. **App name availability.** "GetGo" must be free on App Store Connect; it's a common word
   and may well be taken. Have a second name ready — but note the name and the bundle ID are
   independent, so a taken name costs nothing but a rename.

   **The App ID is registered** (2026-12-16): `com.getgosidequesting.app`, no capabilities
   checked. GetGo needs none — camera, photo library and location are Info.plist usage strings,
   not entitlements. Push Notifications, Sign in with Apple and Associated Domains are all
   deliberately off: the first needs `expo-notifications` which isn't installed, the second is
   only compulsory when you offer *other* social logins, and the third is for `https://` universal
   links while the app uses the `getgo://` scheme.

## 2. The hosted backend, and sign-in on hosted

The schema is already live (see 1.2) — `supabase link` + `db push` have both happened and the
CLI stays logged in, so pushing a new migration is just `supabase db push`.

**Auth config was wrong for this app and has been fixed** (pushed 2026-11-08 via
`supabase config push`, driven by the new `[remotes.production]` block in
`supabase/config.toml`):

| setting | was | now | why it mattered |
|---|---|---|---|
| `email.otp_length` | **8** | 6 | the app's code field is six boxes; an 8-digit code can't be entered |
| `email.enable_confirmations` | true | false | a new email was sent down the "confirm your address" link flow instead of getting a code |
| `site_url` | `http://localhost:3000` | `getgo://` | email links pointed at a dev web server that doesn't exist |
| `additional_redirect_urls` | *(empty)* | `getgo://`, `getgo://auth` | no redirect back into the app was permitted |

`[remotes.production]` exists because the local values are wrong for production — a 1-second
OTP resend window and a `127.0.0.1` site URL are fine locally and an abuse vector live. Keep new
production-only values in that block rather than editing the local ones.

**Getting a sign-in code, in either environment: `npm run otp -- <email>`.** It picks its path
from `EXPO_PUBLIC_SUPABASE_URL`, so it can't hand you a code for the environment you aren't
running:

- **Local** — the stack has *no outbound mail*. Every message is captured by Mailpit at
  <http://127.0.0.1:54324> and never reaches a real address. "I typed my email and nothing
  arrived" is the expected behaviour here, not a bug; the account really was created. The script
  reads the newest captured message and prints the code.
- **Hosted** — calls the Auth admin API's `generate_link`, which returns the code, creates the
  account if needed, and sends nothing. This is the stopgap until SMTP (1.4) exists.

Still outstanding on the hosted project:

- **Seed something to look at** — 0 posts right now, so the feed is empty.
- **`pg_cron` heartbeat.** Free-tier projects **auto-pause after 7 days of inactivity**
  (`CLAUDE.md` → Gotchas). A quiet week with a TestFlight link out takes the backend down.
- **Verify RLS against hosted** by signing in as two accounts and checking a private post isn't
  visible. `supabase test db` only ever ran locally.

## 3. First build and first TestFlight upload

```bash
npx eas-cli@latest login            # Expo account (you're already `pktxxre`)
npx eas-cli@latest init             # writes extra.eas.projectId into app.json — commit it

# The two public client values. They are NOT secret (RLS is the boundary), but .env is
# gitignored and therefore never reaches the build server, so they must live in EAS:
npx eas-cli@latest env:create --name EXPO_PUBLIC_SUPABASE_URL      --value "https://gjrioxuvkohfptpxpmja.supabase.co" --environment production --environment preview --visibility plaintext
npx eas-cli@latest env:create --name EXPO_PUBLIC_SUPABASE_ANON_KEY --value "<publishable key>" --environment production --environment preview --visibility plaintext

npm run build:ios                   # ~15–25 min in the queue; prompts for Apple sign-in and
                                    # creates the bundle id, distribution cert and profile for you
```

Create the app record in App Store Connect (My Apps → +, bundle id `com.getgosidequesting.app`), then:

```bash
# fill ascAppId + appleTeamId into eas.json → submit.production.ios first
npm run submit:ios                  # uploads the latest build to App Store Connect
```

Processing takes 5–30 minutes, then the build appears under TestFlight.

- **Internal testing** (up to 100 people on your own team, added by Apple ID) needs **no
  review** — the build is installable minutes after processing. **This is the fastest route to
  a phone and the one to use first.**
- **External testing** (up to 10,000, public link) needs **TestFlight Beta App Review** —
  usually a day, and it wants the privacy policy URL, a beta description and "what to test".

Afterwards, `npm run testflight` does build-and-submit in one shot.

## 4. App Store Connect — the paperwork, pre-answered

**App Privacy** (Apple's questionnaire; these answers match what the code actually does — if
the code changes, change both in the same commit):

| Data type | Collected | Purpose | Linked to user | Used for tracking |
|---|---|---|---|---|
| Contact Info → Email Address | yes | App Functionality (sign-in) | yes | **no** |
| User Content → Photos or Videos | yes | App Functionality | yes | **no** |
| User Content → Other User Content (captions, handle) | yes | App Functionality | yes | **no** |
| Location → Coarse Location | yes | App Functionality (nearby feed, post location) | yes | **no** |
| Identifiers → User ID (the anonymous visitor uuid) | yes | Analytics | yes | **no** |
| Usage Data → Product Interaction (visit/identify counts) | yes | Analytics | yes | **no** |

Everything else: **not collected**. No advertising identifier, no third-party SDK, no data
broker, no tracking across other apps — which is what makes every "tracking" answer `no` and
means **no `NSUserTrackingUsageDescription` / ATT prompt is needed**. `lib/analytics.ts` logs
exactly two event kinds and nothing about the device.

- **Age rating:** answer **yes** to user-generated content *with* moderation — that lands at
  12+. The in-app guidelines, report (024) and block (025) are what justify the "moderated"
  answer; have them ready to point at in review notes.
- **Category:** Social Networking (secondary: Travel).
- **Sign in with Apple is not required** — the app offers no third-party social login.
- **Privacy policy URL:** deploy the web export and use `<your-domain>/privacy`
  (`npx expo export -p web` → `dist/`, then any static host; Vercel: `npx vercel deploy dist --prod`).
- **Support URL:** same host — or, at minimum, a page naming `atloexo@gmail.com`
  (`lib/support.ts`). A `mailto:` alone is accepted less and less often.

**Review notes — paste this, it pre-empts the predictable rejection:**

> getgo is a diary of real-world "sidequests" people have already done. Browsing needs no
> account — open the app and the feed is live. To test posting or saving, sign in with any
> email address you control: a 6-digit code arrives immediately, there is no password.
> Moderation: every post has "report this quest", every profile has "block", the content
> policy is at settings → community guidelines, and reports are actioned within 24 hours.
> Account deletion is in-app at settings → delete account.

⚠️ **The one decision left on review:** Apple sometimes insists on a demo *account* rather
than "use your own email". Email OTP can't be handed over as credentials. If that rejection
comes, the fix is a password-auth demo account (Supabase supports it; it's a small client
change behind a hidden affordance). Don't build it pre-emptively — most email-code apps pass
with the note above.

**Screenshots:** 3–10 at **1320 × 2868** (6.9", iPhone 17 Pro Max) covers every iPhone size
now; iPad is not needed since `supportsTablet` is false. Capture from the simulator with
`xcrun simctl io booted screenshot`. Shoot the feed, a quest detail with the stamp block, and
compose. Per `DESIGN.md`, no XP counters/streaks/levels in any shot a stranger can see.

## 5. Order of operations, if you want it as a single list

1. ~~Enrol in the Apple Developer Program~~ — done.
2. ~~Hosted backend~~ — done; schema live, auth config fixed.
3. **Custom SMTP** — the one real blocker left for sign-in on hosted; `npm run otp` is the stopgap.
4. Decide seed vs. curated catalog for what testers see.
5. `eas init`, EAS env vars, `npm run build:ios`.
6. App Store Connect record (name check!) → `npm run submit:ios` → **internal** TestFlight.
7. Test on real hardware. The outstanding item from the last session is still true: the
   Pinterest-style swipe and drag-to-dismiss gestures have never been touched by a human
   finger. TestFlight on your own phone is exactly that test.
8. Deploy the web export → privacy + support URLs → App Privacy answers → **external**
   TestFlight (beta review).
9. Screenshots + description → submit for App Store review.

## Optional, high leverage once testers exist

**Add `expo-updates`.** Without it, every JS-only fix is a 20-minute build plus an App Store
Connect upload plus a tester re-install. With it, `eas update` pushes the fix to installed
TestFlight builds in seconds. One dependency, a `channel` per build profile in `eas.json`.
It's the single biggest difference between a slow and a fast beta — it was left out of this
pass only because it changes runtime behaviour and deserves its own commit.
