# Returning to an author's quests

Author profiles now quietly revalidate when they regain navigation focus. Returning from a
quest keeps the loaded page window, not just its first 40 posts. It also checks the viewer's
block preference again, so a change made elsewhere does not leave a mounted profile stuck
with an old grid or an old blocked notice.

## Reads and focus

- The first focus for each **viewer + author** is skipped: `useUserPosts` and the preference
  effect already own their initial reads. An account/author change starts its own initial
  reads and first-focus skip. Token refresh for the same identity does not restart them.
- Later focus runs the existing post loader's **quiet refresh** and an owned `fetchIsBlocked`
  lookup. Posts still use their existing RLS; absence of posts is never used to infer a block.
- The shared loader revalidates all previously opened pages with fresh cursors, committing
  the replacement window atomically. An outage on any page keeps the old rows AND cursor.
  No placeholders or new checking line move an already-loaded grid during a normal refresh.
- Preference reads wait for auth restoration. They are only made by a signed-in visitor to
  another author's page, never anonymously or for one's own profile. Both owner/target filters
  remain in the existing own-row RLS query. No privileged endpoint or schema changes.

## Known, unknown and blocked

An unread preference is not an assumed **unblocked** preference. Before its first successful
read, block/unblock actions are withheld and a reserved-height text line says
**checking block preference…**. Failure offers **couldn’t check your block preference — try
again.** with a 44pt retry. It does not silently turn into “no quests yet.” If readable posts
have already arrived under RLS, they can still be browsed while that first preference is unknown.

Quiet preference failures preserve the last confirmed state and add that same retry. A known
block continues hiding the grid and publishing an empty quest-carousel list, even if a posts
query has since returned rows after an unblock elsewhere. Retry checks the preference and
quietly refreshes the post window too. Empty-state copy is withheld while a signed-in visitor's
preference is unknown, being checked or has a read error; an unavailable preference must not
be misrepresented as proof that the author has no posts.

Reads and mutations share a revision. A late lookup cannot undo an explicit block/unblock;
focus does not start another preference lookup while a mutation is pending. Viewer/author
changes and unmount invalidate old outcomes. Returning A→B→A does not let an abandoned write
hold the new A controls busy or inject its old error. Existing idempotent block/unblock write
semantics and mutation failure copy are unchanged.

A confirmed blocked profile now links to **manage blocked accounts**. It opens the existing
owned `/blocked` manager; its Back control returns to the mounted profile. Unblocking there
is picked up by the new focus refresh. Block controls and the new retry/link have 44pt targets.
A post-only read failure does not hide an already confirmed block's unblock/management actions.
A full post-load retry, when required, retries both the post and preference reads.

Only a focused profile publishes its items (or an empty list when blocked) to the ambient
quest carousel. A read completing after blur may update that profile, but cannot replace the
foreground feed’s ordering. Returning republishes its latest cached list before revalidation.

This is navigation-focus freshness, not realtime or browser-tab-visibility synchronization.
Changes elsewhere are reconciled on the next in-app return or explicit preference retry.
A same-viewer offline post refresh may retain stale rows under the existing cache contract;
viewer changes still immediately clear private content. This does not revoke public photo
URLs, change completion history/XP, rename handles, or alter the frozen quest-carousel order.

## Verification

Unit checks cover first-focus skipping per viewer/author, externally changed preferences,
unknown vs. empty copy, failed reads retaining a known block, retrying both reads, the manager
link, read/write ordering, focus during a mutation, A→B→A outcomes, auth restoration and old
replies after author change/unmount. Existing pagination/privacy tests cover the shared loader.

`e2e/author-profile-refresh.spec.ts` uses actual local OTP, app navigation and RLS:

- Open 80 of 83 synthetic author posts, visit an older quest, hide an early row and the cursor
  row and insert a newer post. Exhaust GET retries on the second refresh page. The old 80-row
  window stays intact, not a partially replaced head. A later real return revalidates both
  pages and reaches the remaining visible archive; private/deleted distractors stay absent.
- Change a block through actual UI in a second tab while the first profile remains mounted
  underneath a quest. Return and see the blocked state, not an empty author. Open the manager,
  really unblock there, then return while the profile's preference GET is unavailable. The
  confirmed old block survives, without revealing the newly returned grid. Retry the same
  owner/author GET and restore the public posts. The source completion is not deleted.

Both cases run at mobile and desktop sizes. Extra fixture cleanup runs before shared account
teardown, including on timeout. No fabricated launch content, hosted writes or database reset.
The focused native lifecycle below covers ordinary return navigation; deep-archive scroll
position and physical-device/performance QA remain separate.

Verified 2026-12-12: **459 unit tests / 64 suites**, clean TypeScript, **64 full-suite browser
checks** against a fresh production export. All 18 focused author/block/privacy browser checks
also passed before the final quiet-checking geometry and focus-only publishing adjustments;
the full export includes both. Logs: `.context/author-refresh-jest-final.log`,
`.context/author-refresh-tsc-final.log`, `.context/author-refresh-e2e-{focused,final}.log`.
Inspected `.context/author-profile-preference-retry.png`. No SQL changed, so pgTAP was not
rerun (latest remains 329/329). Local changes only; no push or deployment.

## Native profile return verified — 2026-12-15

`npm run test:ios:blocks` passed the real quest-byline → author → blocked manager → Back flow
on iOS 26.3. After unblocking in the manager, an unavailable preference GET retained the known
block and hid the grid even though all six public fixture post IDs actually returned afterward.
Explicit retry restored the posts; opening a quest and returning preserved a working profile.
Both lost-unblock outcomes, settings pagination and signed-out cold links passed as well.

No product changes were needed. **47 focused unit tests**, clean TypeScript and exact source
history/fixture-cleanup checks passed. This is a six-post native interaction check, not a native
retest of the 80-row archive above or a performance result. See `NATIVE_QA.md` for reproducible
commands and `.context/native-blocks-*` evidence; browser and pgTAP totals above are historical.
