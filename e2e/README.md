# Browser smoke tests

These tests run the real Expo web app against this workspace's local Supabase stack. Auth,
saved quests, post creation and Storage uploads are not mocked. Only a synthetic fixture
image is served by Playwright, so seeded quest photos do not need an external image service.

## Run

Prerequisites: a Node version supported by the installed Expo/React Native SDK, Docker running,
and the local Supabase CLI. Start the stack and apply migrations without resetting local data:

```sh
npx supabase start
npx supabase migration up --local
npx playwright install chromium
npm run test:e2e
```

Set `EXPO_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321` and the local anonymous key in `.env`, or
export both variables. The runner refuses a hosted backend. It reads `project_id` from
`supabase/config.toml` to find this workspace's local database container via the Docker CLI.
It also needs the local mail catcher on port 54324. It never requests a production service key.

The runner starts and stops its own Metro server on **8082**; leave that port free. Your
normal development server on 8081 is unaffected. It runs Chromium serially at mobile
(390 × 844, touch-capable) and desktop (1280 × 800) sizes. To run one layout:

```sh
npm run test:e2e -- --project=mobile-web
```

To verify a fresh production export instead of Metro's development/SSR server:

```sh
GETGO_E2E_EXPORT=1 npm run test:e2e
```

Playwright exports the current source to `.context/e2e-web` with the same local-only backend
environment, then serves those files on loopback port 8082. It never reuses an older export.
This mode avoids live Metro rendering delays; assertions and backend calls are unchanged.

## What is checked

- Browse a quest → save → email OTP → invalid-code recovery → first-time handle claim → save
  completes automatically → saved log → reload retains the session and saved quest.
- Choose an actual file through the browser picker → upload to local Supabase Storage → create
  a real post → load its uploaded image → find the post in your log. Database assertions confirm
  the save and post/photo rows were persisted.
- Cold quest links and signed-out `/you` have working exits.
- First-time sign-in through a cold `/you` link keeps the handle step mounted after OTP creates
  the session; claiming the handle opens the log, and reload restores it without a new prompt.
- Settings stays open when a signed-in user reloads, while signed-out settings redirects home.
- Tab taps and horizontal wheel input update selection; quest carousel pages continue mounting
  beyond the initial neighbours.
- A downward mouse drag dismisses the quest sheet when it is at its top.
- Web tabs expose their selected state to assistive technology.
- A noisy PNG larger than 12MB is actually encoded/uploaded as a JPEG below 500KB and no more
  than 1600px on its long edge. Stored dimensions and request bytes are checked.
- Dropping the response **after** a successful post commit preserves a read-only draft;
  retry reuses the ID and upload, leaving one post and one XP award.
- Dropping an upload acknowledgement retries the same immutable file key. Editing that
  upload-only failure instead creates a new intent and removes the old unused upload.
- Leaving after a lost post response retains the committed photo, verified by loading it.
- Author-only removal of a public/private completion: cancel the confirmation, remove it,
  drop the successful reply, retry the same ID, and return to an empty log. Owner/anonymous
  deep links become not-found; database checks preserve the completion count, ordinals and XP.
- Remove a saved quest after cancelling once: drop the DELETE before/after commit, retry
  the same account/template filters, check the stamp and already-mounted saved log clear,
  explicitly save again, and reload the saved log. The source post and ordinal remain intact.
- Cross-tab sign-out while private feed/nearby/profile/detail content is loaded. Hold the
  reader's new queries and require private captions/images (including hidden stack/zoom
  copies) to disappear before the anonymous RLS responses return. Then check access is denied
  without deleting the original private post. See `VIEWER_ISOLATION.md`.
- Reloading compose after a lost committed response, or a request dropped before it reaches
  Postgres, restores the same private submission. Checking reuses its exact ID and uploaded
  photo without the original picker blob, leaves one post/photo and 50 XP, then clears the
  reminder. Both cases run at mobile and desktop sizes.

After-commit response-loss scenarios call through to the real backend before aborting the
browser reply; before-commit cases abort without sending the operation. Neither stubs a
successful API result. See `PHOTO_POSTING.md` and `SAVED_QUESTS.md` for the retry contracts.

Each test creates unique accounts, templates and posts. Teardown removes only that test's
rows and uploaded objects; it never resets the database or edits existing seed data. Privileged
SQL is used for fixture setup/cleanup and persistence assertions, **not** to claim RLS security
coverage. RLS assertions remain in the pgTAP suite. Captured test emails remain in local Mailpit.

`save-date.spec.ts` checks historical saved stamps on reload, explicit removal/resave, and
lost write/date-confirmation responses. It compares the retried bookmark's actual timestamp
to its first commit, so a duplicate save cannot quietly redate the stamp. Only a disposable
test-owned bookmark is backdated for the historical-date precondition.

`sign-out.spec.ts` drops logout requests before/after the real server handles them, checks
the inline retry without false navigation, then retries against Supabase and confirms a cold
settings visit cannot restore the signed-out identity. Mobile and desktop run both cases.

## Results and limitations

`saved-bookmarks.spec.ts` manages all owned metadata, including 35 bookmarks with private,
deleted, blocked or missing sources. It confirms/cancels, drops DELETE before/after commit,
retries exact row IDs, pages through a GET outage after an earlier removal, and returns to the
saved tab. Another case resaves via actual quest UI in a second tab during lost removal
confirmation, then proves retry cannot delete the new row/date. Hidden content and foreign
bookmarks remain absent. See `SAVED_BOOKMARKS.md`.

`author-profile-refresh.spec.ts` returns to an 80-post author browse through a failed second
refresh page, retains the complete old window, then revalidates it on a later return. It also
changes a block through real UI in another tab, returns to the cached profile, unblocks via
its manager link and retries a preference-read outage without assuming unblocked. Both layouts
use the local backend and actual RLS; see `AUTHOR_PROFILES.md`.

`nearby-pages.spec.ts` continues through exact distance ties, removes the cursor's post, retries
an outage without recapturing GPS, opens an older own-private completion and refreshes the
loaded window. Device movement alone retains the origin; explicit **update location** starts
again at the new origin. Private/deleted/blocked/unlocated fixtures stay hidden. See
`NEARBY_PAGINATION.md`. Run pgTAP separately from browser fixture population: the older nearby
ordering test assumes a small catalog before applying its limit.

`saved-pages.spec.ts` continues through saved-bookmark tuples, skipping 45 newer unavailable
sources and limiting a 1,005-redo template to one visible representative. It checks offline
retry, resave around the cursor, private-own source access, saved-date correctness, unsave/
loaded-window refresh, and an honest empty state with retained bookmarks. Extra fixtures
register cleanup as a dependent fixture so it runs before shared account teardown on timeout.

`post-pages.spec.ts` exercises time-feed/profile continuation across identical microsecond
timestamps, offline page retry, insertion/removal between pages and loaded-window focus refresh.
It also reaches an older private post in the owner's log. Only synthetic test-owned fixture
posts/photos are inserted; all product reads use actual RLS and cleanup targets exact IDs.

`blocked-accounts.spec.ts` follows profile block → settings → unblock, cancels once, loses the
DELETE before/after commit and retries the same filters. It also checks a 31-account synthetic
block list can continue after removing an earlier row without skipping the final account.
All additional identities/blocks are test-owned and cleaned in `finally`.

Reports, failure screenshots, traces and completed-post screenshots live under `.context/`.
Open the latest report with `npx playwright show-report .context/e2e-report`.
Traces can contain local test-session details; do not publish them unreviewed.

This verifies **web Chromium**, not native iOS/Android gestures or live SMTP delivery. A mobile
viewport and browser mouse drag are not evidence of native finger-driven gesture arbitration.
Use the simulator/real-device pass and TestFlight runbook for those checks. Jest remains
separate (`npm test`); it deliberately excludes `e2e/`.
