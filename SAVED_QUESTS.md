# Saved quest management

Open a saved quest and choose **remove from saved**, then confirm the same action. **keep it**
cancels before any request is sent. Removal affects only your bookmark on that quest template;
the post, photos, completion counts, stamped ordinals and XP are unchanged. You can explicitly
save it again afterwards. The already-mounted saved log refreshes on return (032's log work).

## Retry and identity contract

- `unsaveQuest(userId, templateId)` deletes from `saves` with **both** filters. The existing
  own-row DELETE policy in migration 005 is the authorization boundary. No schema change,
  privileged RPC, post deletion or XP arithmetic was added.
- `useQuestSave` holds an explicit save or remove intent, not a toggle. Double taps share an
  in-flight guard. After an uncertain DELETE response, retry sends the same DELETE; it cannot
  accidentally save the quest back. A missing bookmark is a successful idempotent removal.
- The saved button/stamp remain until a removal acknowledgement. Failures are inline. Once a
  removal might have committed, **keep it** is hidden: it cannot truthfully promise to cancel
  that request. Back still works; a later page mount reads the actual server state.
- Account + post scope and request revisions prevent an old read from erasing a new save or
  resurrecting an unsave. Signing out/changing quests immediately hides previous save UI.
  An abandoned template mint cannot proceed into a save after the page unmounts.
- The template returned from minting is retained, so a first-of-its-kind post can be unsaved
  and resaved without allocating another template. Template minting remains server-idempotent.
- `saveChanges` distributes **confirmed** mutations to mounted completion pages for the same
  account/template. It stores no user content or bookmark cache. A neighbouring completion's
  old read is invalidated; unrelated templates/accounts do not change. Confirmations close
  after removal rather than reopening if a neighbouring page later resaves the quest.
- Initial saved-state read failures have an inline read retry. Saving remains idempotent and
  available during the initial read; a late response cannot overwrite that explicit action.

## Saved dates

The stamp uses the bookmark's stored `saves.created_at`, not the device's current time.
Reopening an old save, retrying a save, or viewing a different completion of the same template
keeps that original timestamp. After confirmed removal, an explicit resave creates a new row
and receives a new server timestamp. The display remains `SAVED · 12 AUG`, interpreted in the
viewer's local timezone; no timezone or year format change is introduced.

`getSavedAt` reads only `created_at`, filtered by both account and template under existing RLS.
`saveQuest` keeps the ignore-duplicate upsert, then reads the timestamp back: a conflicting
DO NOTHING does not return the pre-existing row. If either the write acknowledgement or date
confirmation fails, the inline save retry stays available and no speculative dated stamp is
shown. Retrying the same upsert preserves the existing row/date. A missing/invalid confirmation
is an error, never a fallback to today's date. Confirmed same-template events carry the date
to neighbouring pages; dates clear on removal/account changes with the bookmark state.

The SaveStamp animation is unchanged. This work does not add offline queues, cross-device
realtime synchronization. A separate text-only bookmark manager now handles saves without a
visible source post; see `SAVED_BOOKMARKS.md`.
No automatic background save/removal is introduced.

## Older saves and source visibility

The saved tab now offers **load more** in save order, not source-post order. Pages hold up to
40 visible saved quests, with one extra row as lookahead. Continuation uses the bookmark's
`saves.created_at DESC, saves.id DESC` tuple and preserves the wire timestamp's microseconds.
The tile still opens a post ID; that post is never used as the bookmark cursor. Re-saving an
earlier bookmark does not shift an offset or consume a later page slot.

`fetchSavedQuestsPage` uses one ordinary PostgREST query against `saves`, explicitly filtered
to the owner under existing RLS. Nested `quest_templates!inner → posts!inner` joins require a
visible source before the root limit/lookahead. Templates with only private, deleted, blocked
or missing sources do not prevent older visible saves from being reached. The post embed is
ordered by completion ordinal, then ID, and limited to **one per template**. A popular template
cannot consume the overall response budget and obscure another template's visible fallback.
The lowest-ordinal visible post supplies the real photograph; the canonical template title
and no-rarity saved-tile presentation are unchanged. Own private sources remain visible to
their owner. The old array API delegates to this query for one-batch callers.

The existing lazy/account-scoped loader supplies page retries, deduplication and atomic
loaded-window focus refresh (see `POST_PAGINATION.md`). Failed continuation retains the grid
and retries the same bookmark tuple. Returning after an unsave refreshes all opened pages,
not just the first 40. Changing account clears every loaded page and its cursor.

The empty state says **no saved quests to show**, with **saved quests appear here while a post
is available to you.** It does not claim that no bookmarks exist when their sources are hidden.
Those bookmarks are retained, not automatically deleted. The selected saved tab now links to
**manage saved quests**, a separate owned metadata list that can remove a precise bookmark
without opening a post. See `SAVED_BOOKMARKS.md`. No schema/RLS/grants, new RPC,
background mutation, offline queue or cross-device realtime synchronization was added.

## Verification

```sh
npm test -- --runInBand
npx tsc --noEmit
supabase test db
GETGO_E2E_EXPORT=1 npm run test:e2e
```

The new unit cases cover explicit removal/resave, duplicate taps, uncertain outcomes, stale
reads, account/quest changes, abandoned minting, minted-target reuse, read retry and shared
completion-page state. `005_unsave_test.sql` checks actual RLS, precise deletion, idempotency,
resave and unchanged completion/XP history. It runs transactionally against local fixtures.

`e2e/unsave.spec.ts` uses real local OTP, Postgres and Supabase: cancel, drop a DELETE before
or after it commits, retry the same filters, verify the stamp/log clear, explicitly resave,
reload the log, and check the post/ordinal remain live. Both mobile and desktop run each case.
Only test-owned fixtures are cleaned; no hosted backend/reset is used. Native interaction QA
for this new control remains a separate release check.

Verified 2026-12-11: **351 unit tests / 54 suites**, **301 pgTAP tests / 27 files**, **30 browser
checks** and clean TypeScript. Logs: `.context/unsave-{jest-verified,tsc,pgtap-verified,e2e-verified}.log`.
Inspected retry screenshot: `.context/unsave-retry.png`.

`e2e/save-date.spec.ts` backdates only its own disposable bookmark, reopens it twice and
checks the historical visible/accessibility date. It then removes/resaves, loses either
the committed write response or the date confirmation, retries, and verifies the actual
stored timestamp is unchanged with exactly one row. Both mobile and desktop run each case.

Verified 2026-12-12: **377 unit tests / 55 suites**, **42 browser checks** and clean TypeScript.
No SQL changed; pgTAP was not rerun (the prior 301-test result remains the latest DB run).
Logs: `.context/save-date-jest.log`, `.context/save-date-{tsc,e2e}-verified.log`.
Inspected historical-date screenshot: `.context/save-date-persisted.png`. Native date-flow QA
is still separate.

`e2e/saved-pages.spec.ts` creates only synthetic local fixtures: 43 visible saves behind 45
newer unavailable sources, an own-private source, a hidden origin with a visible fallback at
ordinal 2001, and another template with 1,005 visible redos. Actual browser queries must return
one source per bookmark and continue in save order. The test exhausts transport retries,
resaves an earlier bookmark, reaches all visible saves, opens the older private source with
its real saved-date stamp, unsaves it, and refreshes both loaded pages. Finally every remaining
source is hidden and the truthful empty state appears while bookmarks still exist. Mobile and
desktop run the same case. A dependent cleanup fixture runs before shared account teardown;
its ID-scoped cleanup is idempotent and also runs from the body's `finally`.

Verified saved pagination 2026-12-12: **426 unit tests / 60 suites**, **58 full-suite browser
checks**, clean TypeScript. Logs: `.context/saved-pages-jest.log`,
`.context/saved-pages-{tsc,e2e}-verified.log`. Inspected retry screenshot:
`.context/saved-pages-retry.png`. No SQL changed; pgTAP not rerun (prior 301-test DB result).
Native interaction/large-log performance QA remains open.
