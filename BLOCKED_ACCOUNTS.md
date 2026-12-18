# Blocked account management

Open **settings → blocked accounts** to find accounts you have hidden, even when their posts
are no longer reachable from your feed. Each row offers **unblock**, an inline confirmation,
and **keep blocked** before a request is sent. No new block behavior, privacy mode or social
graph is introduced: blocking remains a one-way viewer preference under migration 025.

## Reads and pagination

- `fetchBlockedAccounts` queries `blocks` with an explicit `blocker_id` filter and existing
  own-row RLS. The embedded handle uses `blocks_blocked_id_fkey`, not the blocker relationship.
  No post/photo reads, service key, privileged RPC, grant or schema change is needed.
- Pages contain up to 30 accounts, plus one lookahead to decide whether **load more** exists.
  They are ordered by stable blocked-account UUID, not alphabetically or by recency. The
  continuation is `blocked_id > lastReturnedId`; removing a row cannot shift an offset and
  skip an unseen account. UUIDs are not displayed. Missing handles read **account without a
  handle**, rather than guessing the account was deleted.
- A failed first read shows an inline retry, not a false empty list. A failed later page keeps
  loaded rows and retries the same cursor. Requests are coalesced; rows are deduplicated.
- The screen waits for auth restoration and redirects signed-out deep links home. Account
  keys and hook owner/request guards clear previous names/confirmation/errors on account
  changes and reject late queries or captured callbacks. No persistent block-list cache exists.

## Unblock outcomes

`unblockUser` retains both blocker and blocked ID filters. Deletion is idempotent under 025's
own-row policy. The account row remains visible until acknowledgement. Duplicate taps share
an in-flight guard. After an uncertain outcome, **keep blocked** is hidden because the DELETE
may already have committed; the inline error retries the same DELETE, never a toggle or reblock.

Acknowledgement removes only that row. It also invalidates older list/page reads so they cannot
restore an unblocked row. The existing continuation remains valid, even if that account was the
cursor row. A superseded page can be requested again using the same cursor. Other accounts and
blocks are untouched. Late mutation outcomes from an abandoned account/page cannot affect its
replacement. Posts, saves, completion ordinals and XP are never modified by unblocking.

This is not cross-device realtime synchronization or an offline mutation queue. New blocks
created elsewhere during pagination may need a fresh visit to appear. Existing profile block
controls and feed focus-refresh behavior are unchanged. Native simulator coverage is recorded
below; physical-device, Android and performance checks remain separate.

## Verification

Unit checks cover scoped query/relationship shape, lookahead, exact final pages, absent handles,
read and page failures, cancellation, duplicate taps, uncertain DELETE retry, account changes,
stale callbacks and a page arriving after confirmed removal.

`e2e/blocked-accounts.spec.ts` uses real local OTP and RLS: block a real test-fixture author via
their profile, find them through settings, cancel, lose an unblock request before/after commit,
retry exact filters, reload the empty list and find their public quests again. A separate
31-account synthetic fixture removes an earlier row, loads the next page and checks the last
account is not skipped. Mobile and desktop run all cases. Fixture setup/cleanup is privileged
local SQL; product reads and actions use the real app. No hosted writes or database reset.

Verified 2026-12-12: **408 unit tests / 57 suites**, **52 full-suite browser checks**, clean
TypeScript. After strengthening the feed-response assertion, all six affected browser cases
passed again against a fresh export. Logs: `.context/blocked-jest.log`, `.context/blocked-e2e.log`,
`.context/blocked-{tsc,e2e-focused}-verified.log`. Inspected retry screenshot:
`.context/blocked-unblock-retry.png`. No SQL changes; pgTAP not rerun (prior 301-test DB result).

## Returning to a blocked profile

Confirmed blocked author profiles now link directly to this manager. Back returns to the
mounted profile, which refreshes its posts and owned block preference. If that preference read
fails, its last confirmed block remains visible with an inline retry, rather than silently
assuming unblocked or showing a false empty author. See `AUTHOR_PROFILES.md` for the ordering,
focus and retry contract. Block/unblock writes and this manager's own pagination are unchanged.

## Native lifecycle verified — 2026-12-15

`npm run test:ios:blocks` passed on the dedicated iOS 26.3 simulator with actual OTP, quest
byline/profile navigation, block/unblock cancellation, lost DELETE acknowledgements before and
after real commit, exact-filter retries, and retained known-block state during a failed profile
preference lookup. Settings' 31-account list retained all other IDs/dates after removing an
earlier row and retrying an unavailable continuation. Sign-out/cold links showed no old manager.

Source posts/photos/ordinals/saves/XP were unchanged; all 33 exact fixture identities and their
related rows/objects were independently confirmed absent after cleanup. **47 focused unit tests**
and TypeScript also passed; no new policy, schema, product fix or fresh pgTAP run. See
`NATIVE_QA.md` for the HTTP-only fault boundary, command, trace and screenshot paths. Large-list
memory/scroll performance and hardware/Android behavior are not established by this pass.
