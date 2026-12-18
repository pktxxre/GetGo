# Reaching older completed quests

The time feed, `/you`'s **quests** tab and author profiles now have **load more** below the
grid. Each page contains up to 40 visible posts. The feed count adds `+` while more are known
to exist, rather than presenting the first page's count as the entire available archive.
The existing popular/rarest labels still show the time feed; this does not implement ranking.

## Query contract

- `fetchFeedPage` and `fetchUserPostsPage` read `posts` under existing RLS, with the existing
  soft-delete condition and optional author filter. No schema, grants, RPC or XP changes.
- Order is `created_at DESC, id DESC`. A continuation reads strictly before the final
  displayed timestamp/ID tuple, not by row offset. Equal timestamps cannot skip or duplicate
  posts. Newer insertions or removal of an earlier row do not move that boundary.
- Timestamps stay in the original PostgREST string, including microseconds. Converting a
  cursor to a JavaScript Date and back would lose precision. Cursor input is validated before
  constructing the PostgREST OR expression. UUIDs and timestamps are not displayed in controls.
- One extra visible row is requested as lookahead, then omitted from the rendered page. The
  continuation points to the final displayed row, not the lookahead. An exactly-full final
  page has no dead-end button. Hidden rows are filtered by RLS before the query's limit.
- The older array-returning `fetchFeed`/`fetchUserPosts` entry points remain available for
  existing one-batch callers; the app's paginated hooks use the new page APIs.

## Loaded content and refresh

`usePostList` accepts either a page or an unpaginated array. Only page results have a cursor.
The same loader now pages saved quests using bookmark tuples and a bounded visible-source
query (see `SAVED_QUESTS.md`). Nearby now uses its own exact point/ID cursor bound to the
opted-in browsing origin; see `NEARBY_PAGINATION.md` for the distance and location contract.

Loading more never replaces ready photos with placeholders. Duplicate taps share an in-flight
guard; replies are deduplicated by post ID. Failure keeps the loaded rows and continuation,
shows an inline retry, and retries the same cursor. A newer refresh supersedes an older page
request, so a late reply cannot restore removed rows.

Author profiles now participate in navigation-focus refresh, alongside the feed and own log
(see `AUTHOR_PROFILES.md` for preference/read-error handling). Focus refresh keeps the loaded window: if two pages were opened, it refetches up to two pages
from the head using newly returned cursors. It commits the refreshed window only once all
required reads succeed (or the archive ends). Failure on any page preserves the old rows and
cursor together, never a fresh first page joined to unchecked older data. Loading more is
disabled during that refresh. An explicit full reload resets to the first page.

Viewer + target scope still controls every row, cursor, error and captured callback. An auth
change clears all loaded pages before a new read finishes, including private older posts.
Unmounted/superseded window refreshes cannot issue further page reads. Token refresh for the
same viewer preserves the list. The existing quest carousel receives all loaded IDs in order;
its frozen ordering and small mounted-page window are unchanged.

## Verification

Unit coverage exercises tuple query shape and timestamp precision, lookahead/final pages,
malformed cursors, retained-content retry, duplicate taps/rows, stale page invalidation,
atomic multi-page refresh success/failure, account changes and unmount during refresh. Existing
viewer-isolation and saved/nearby refresh tests continue to cover their shared loader.

`e2e/post-pages.spec.ts` inserts only synthetic, test-owned posts/photos into the local backend:
83 public posts share an exact six-decimal timestamp, alongside private/deleted rows. Actual
browser queries paginate them, exhaust transport retries during an outage, then continue after
an earlier row is soft-deleted and a newer row inserted. Returning from an older quest refreshes
the loaded 80-row window; the author profile reaches every visible post and hides private/
deleted rows. A separate 41-post own log opens its older private post and retains both pages
after returning. Both mobile and desktop run the cases. Teardown removes only fixture IDs.

This is bounded, explicit loading, not an offline cache, live/realtime feed or virtualized grid.
Native interaction/performance checks remain separate from Chromium viewport coverage.

Verified 2026-12-12: **421 unit tests / 59 suites**, **56 full-suite browser checks**, clean
TypeScript. Final query-boundary checks also passed independently after the empty-author guard.
Logs: `.context/post-pages-jest-verified.log`, `.context/post-pages-query-verified.log`,
`.context/post-pages-{tsc,e2e}-verified.log`. Inspected retry screenshot:
`.context/post-pages-retry.png`. No SQL changed; pgTAP not rerun (prior 301-test DB result).
