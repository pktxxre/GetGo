# Viewer-scoped reads and cached previews

PostgreSQL RLS applies when a request executes; it cannot clear data already rendered in a
client. Feed/detail/nearby reads previously stayed mounted across sign-out/account changes,
and profile lists were keyed only by the requested author. A private caption/photo loaded
for A could therefore remain visible until a later fetch/navigation. Four new hook regressions
reproduced this before the change (`.context/viewer-before.log`).

## Contract

- `useViewerScope` distinguishes session restoration, anonymous access and a signed-in user
  ID. It does not scope by access token: refreshing a token for the same user does not discard
  content or trigger redundant fetches.
- `usePostList` keys state by **viewer plus requested collection/author**. `useFeed`, profiles
  and saved lists share this loader. A viewer change returns empty rows immediately, before
  effects or the next request finish. Initial restoration does not issue temporary anon reads.
  Request revisions reject old/superseded responses and captured old-viewer retry callbacks.
- A same-viewer quiet refresh still preserves ready content on failure. This does **not**
  extend across viewers: if the new query fails, previous private rows stay absent.
- `useQuest` similarly keys by viewer and post. Switching viewers clears the loaded detail
  and reruns the RLS lookup; a denied/missing post is not-found, a failed request is retryable.
- `useNearby` stays lazy. Auth changes reuse an already captured, opted-in device location;
  they do not fire another permission prompt. After denial/interrupted location capture,
  permission can be requested again only through the user's explicit retry. Old/unmounted
  location work cannot continue into a new backend query.
- `FeedListProvider` tags the ambient carousel ordering/previews with the viewer and rejects
  stale publishers. The quest sheet drops its frozen captions/photos/neighbours on viewer
  change, keeps only the active post ID and repositions to one page without a photo preview.
  Zoom overlays and QuestPage's fallback photo also stop using old-viewer previews.
- The active QuestPage is deliberately **not remounted** for this reset. OTP establishes a
  session before first-time handle setup completes; its AuthSheet and pending save intent must
  survive that legitimate anonymous → signed-in transition. The existing onboarding browser
  checks continue to exercise that path against real local Auth.
- Rating selection/errors, report-sheet visibility and block preference/confirmation state
  are scoped too. Old rating/block responses cannot update another viewer's UI. A report
  draft is not carried into another account.

This changes client rendering/cache lifetimes, **not server permissions or media delivery**.
There is no claim of erasing browser/device image caches or revoking already-shared public
bucket URLs. Photo-link retention described in `POST_REMOVAL.md` is unchanged. No schema,
dependencies, storage policies, analytics events or persistent client data were added.

## Verification

`__tests__/viewer-isolation.test.tsx` covers loaded rows, stalled/failed new queries, late
old replies, restoration, same-viewer token refresh, stale callbacks and location behavior.
Provider/sheet regressions check preview invalidation without remounting the active page;
other focused cases check personal block/rating/report state.

`e2e/viewer-isolation.spec.ts` uses real local OTP + authenticated private post reads. A second
tab signs out through the actual settings UI; Supabase broadcasts the change to the reader.
The reader's new post/nearby requests are deliberately held. Tests require private captions
and **all** image DOM nodes (including hidden stack/zoom copies) to disappear before releasing
those requests. Then the actual anonymous RLS responses resolve. Feed, nearby, profile and
detail run at mobile and desktop sizes. The synthetic private posts are test-owned fixtures,
never catalog content, and are cleaned by the shared runner.

Commands: `npm test -- --runInBand`, `npx tsc --noEmit`, and
`GETGO_E2E_EXPORT=1 npm run test:e2e`. Logs live under `.context/viewer-*`.
Native auth-transition/gesture QA remains separate; earlier native evidence predates this work.

Verified 2026-12-11: **370 unit tests / 55 suites**, **38 production-export browser checks**,
TypeScript clean. Logs: `.context/viewer-{before,jest-verified,tsc,e2e-verified}.log`.
Inspected held-query screenshot: `.context/viewer-private-cleared.png`.
