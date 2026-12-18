# Managing every saved bookmark

The selected **saved** tab in `/you` now links to **manage saved quests** (`/saved`), even when
its grid is empty or failed. The manager lists all of the viewer's bookmarks, including those
with no visible post to open. It is an authenticated, text-only list with titles, actual saved
dates and individually confirmed removal. Back returns to the saved tab; a cold authenticated
link falls back to `/you`, while signed-out links wait for restoration then return home.

## Metadata and paging

`fetchSavedBookmarks` reads only owned `saves.id`, `template_id`, `created_at` and the public
quest template's title. It does **not** join posts or fetch their captions, authors, photos,
locations or availability reasons. There are no private templates in the existing model (002);
post privacy and own-row bookmark RLS remain unchanged. If a title is unavailable, the list
uses **saved quest**, not a guessed title or an implementation ID. It does not label individual
sources as deleted/private/blocked or imply that unavailable quests were never completed.

This differs intentionally from the saved **photo grid**, whose source joins require a visible
post. The manager must not drop a bookmark just because that post is unavailable. It reads 30
rows plus lookahead, ordered by save timestamp and ID descending. The cursor is the final
shown bookmark tuple, with original microseconds preserved. The pure tuple validation/filter
is shared with time-feed and saved-grid reads in `lib/cursors.ts`; those query contracts are
unchanged. Removing an earlier row cannot shift the next page like an offset would.

Page failures retain loaded rows and the same cursor. Duplicate taps share an in-flight guard,
and duplicate rows are merged by bookmark ID. A confirmed removal invalidates older page
replies, so an already-started response cannot resurrect that row. The next boundary is still
valid if its own row disappears. Initial read failures have a distinct retry, never a false
**NOTHING SAVED** message. Only a genuinely empty owned bookmark result gets that empty copy.
Dates use stored `saves.created_at` in the viewer's local timezone, with the year included;
there is no current-device-date fallback or new saved-stamp animation.

## Exact-row removal, uncertain outcomes and resaves

A row's **remove from saved** opens an inline confirmation; **keep it** cancels before sending.
`removeSavedBookmark` deletes with all three filters: **owner + bookmark ID + template ID**.
The existing 005 own-row DELETE policy is still the authorization boundary. Neither posts,
photos, templates, completion counts, stamped ordinals nor XP are mutated.

The exact row ID matters: after a lost response, retry must not delete a newer explicit save
of the same template. A failed DELETE or failed state readback keeps the original row, inline
**couldn’t confirm removal — try again.**, and the same-row retry. Once a request has been sent,
**keep it** is hidden because it cannot truthfully cancel a possibly committed operation.
Repeated taps coalesce; no optimistic row removal or toggle is used.

After an acknowledged DELETE, `getSavedAt` checks that viewer/template's current saved state.
If absent, mounted completion pages receive a confirmed unsaved event, then only the removed
row leaves the manager. If another page/device explicitly saved a **new row** meanwhile, its
real timestamp is published instead; the manager reloads from the head so it does not falsely
claim an empty log or retain the deleted row's old date/confirmation. No second delete targets
that new bookmark. If this reload fails it gets an honest read retry, not a false empty state.
The existing one-shot quest-page unsave still expresses template intent; the manager's operation
instead targets the precise listed bookmark snapshot. Neither creates an offline mutation queue.

## Identity and navigation

The manager waits for auth restoration and keys its mounted content by account. Names, dates,
confirmations, errors and cursors disappear on account switch; late outcomes and captured
old-account list callbacks cannot update the new owner's UI. The hook also independently guards
owner/request revisions, and row actions have alive/in-flight guards. Confirmed save events
are account/template-scoped, not retained as a content cache. This is not realtime sync: reopening
reads fresh data, and an explicitly detected resave refreshes the manager, but there is no
background polling or cross-device queue.

The management action is exposed only on the selected saved tab; its space stays reserved
in the neighbouring cached page so swiping does not shift the photo grid.

Opening an opaque manager page exposed a web pager bug: the hidden `/you` DOM could report a
zero scroll offset and switch **saved** back to **quests**. `/you` now ignores background settle
events and restores its selected tab without animation on the next focused frame. Its focus
refresh still skips the initial load and revalidates already opened pages. A genuine foreground
swipe still changes tabs. No gesture thresholds, springs, photos or rarity styling changed.

## Verification

- API checks cover owned metadata-only selects, optional titles, bounded lookahead, timestamp
  precision, invalid cursors/dates, exact-row DELETE filters, uncertain readback and resave dates.
- Component/hook checks cover auth/cold exits, real dates, confirmation/cancel, duplicate taps,
  uncertain outcomes, scope changes, page retry/deduplication, stale page/removal callbacks and
  detected resaves. Own-log checks cover the selected empty-tab management link and ignoring
  background pager settles while keeping genuine foreground swipes available.
- `005_saved_bookmarks_test.sql` uses actual anonymous/authenticated roles: own metadata remains
  readable without source access, foreign bookmarks/posts stay hidden, exact-row deletion cannot
  touch another account or a newer resave, and source completion/ordinal/XP history remains.
- `e2e/saved-bookmarks.spec.ts` uses real local OTP and app navigation. Thirty-five synthetic
  private/deleted/blocked/missing-source saves remain reachable alongside a visible original.
  Cancel, lose a DELETE before/after commit, retry its exact filters, then exhaust a later-page
  GET outage and reach the rest after removal of an earlier row. Hidden captions/images are
  absent and only public template metadata is requested. Foreign bookmarks stay absent. Return
  retains the saved tab and its original visible quest. Another case loses readback after a
  committed delete, explicitly resaves through real quest UI in a second tab, retries the old
  ID and proves the new bookmark/date survive and reappear. Both layouts run all cases.

Only synthetic test-owned rows/uploads are cleaned, including dependent cleanup on interruption.
No database reset, new dependency, schema/grant change, privileged RPC, hosted write or deployment.
Native interaction now has the repeatable `npm run test:ios:log` harness: real OTP/cold session,
33 bookmarks across the page boundary, cancel/removal, manager and quest return, selected-tab
swipes and sign-out. This exposed and fixed the quest back chip's status-bar overlap. See
`NATIVE_QA.md` for the 2026-12-13 native pass and database invariants. Hardware and large-list
memory/performance QA remain separate.

Verified 2026-12-13: **477 unit tests / 66 suites**, **340 pgTAP checks / 29 files**, clean
TypeScript, **70 full-suite production-export browser checks**. After final reserved-link
geometry, both mobile/desktop removal-return cases passed again against another fresh export,
along with 21 focused unit checks. Logs: `.context/bookmark-manager-jest-final.log`,
`.context/bookmark-manager-pgtap.log`, `.context/bookmark-manager-tsc-final.log`,
`.context/bookmark-manager-e2e-{return,final,geometry}.log`,
`.context/bookmark-manager-geometry-unit.log`. Inspected
`.context/bookmark-manager-removal-retry.png`. Local only; no push or deployment.
