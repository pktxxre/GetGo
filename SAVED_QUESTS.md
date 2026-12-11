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

The existing SaveStamp animation/date behavior is unchanged. This work does not add offline
queues, cross-device realtime synchronization or an editor for bookmarks whose template has
no visible source post. No automatic background save/removal is introduced.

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
