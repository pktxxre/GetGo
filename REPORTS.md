# Reporting a quest

Signed-in viewers can report another author's readable quest from its detail page. Anonymous
viewers and the author do not get the action. The server's existing `024_reports.sql` owns
visibility, reporter identity and the unique `(post_id, reporter_id)` rule. Reports are private
to their reporter under RLS; moderation remains out of band, not a client capability.

## Form and retry contract

- A reason is required; a note is optional and capped at 500 characters. Empty/whitespace
  notes normalize to null before INSERT.
- Closing before sending files nothing. Opening again starts a clean form.
- The first send synchronously owns the in-flight request. Rapid taps cannot send twice;
  reason and note are read-only while pending. Close/Back remains navigation, not retraction
  of an already-sent report.
- A successful INSERT shows the acknowledgement. A failed/unconfirmed reply stays inline,
  retains the selected reason/note, and offers explicit retry. There is no automatic resend.
- A retry may find that the first INSERT already committed. The server's `23505` duplicate
  reply gets the existing **already reported** message, not a false new acknowledgement.
  Neither retries nor deliberately filing again can edit the original ID/date/reason/note.
- Form state belongs to one post/reporter pair. Changing either resets the form immediately;
  late replies from an unmounted/replaced form cannot acknowledge another target's report.
- A native keyboard-avoiding viewport and interactive scrolling keep note entry and the send action reachable.

Reporting itself never removes a quest, deletes photos, blocks its author, changes bookmarks
or modifies completion/ordinal/rating/XP history. Review outcomes are a separate operation.

## Verification

`__tests__/report-sheet.test.tsx` checks pending-input locks, rapid send coalescing, identity
reset/late replies, cancellation, success and errors. `__tests__/reports.test.ts` checks only
the client INSERT shape/note normalization; real-role RLS lives in `supabase/tests/024*`.

`e2e/reports.spec.ts` exercises real local Auth/Postgres with mobile/desktop production exports.
It holds a request to verify pending controls, returns HTTP 503 before forwarding or after a
real commit, explicitly retries, then deliberately submits different duplicate content.
The original report and source history must remain byte-for-byte unchanged. Test-owned
accounts/rows are removed by the existing exact fixture teardown.

`npm run test:ios:reports` uses real native touches, OTP/handle, note entry/keyboard scrolling,
before/after-commit HTTP failures, retry/duplicate messages, report/quest Back, sign-out and
anonymous action absence. Its loopback-only proxy never fabricates a successful INSERT;
SQL seeds an owned bookmark and verifies exact report/history state. See `NATIVE_QA.md` for
prerequisites, artifact paths and simulator/HTTP-vs-physical-device limitations.


## Verified 2026-12-18

**501 unit tests / 67 suites**, clean TypeScript and **4 fresh-export browser cases** passed
again after the keyboard-avoiding viewport fix. The complete native mode passed with six
report requests and two immutable report rows: before-commit **503/201/409**, after-commit
**503/409/409**. Actual cancellation, keyboard note entry/scroll/send, changed-content duplicates,
report/quest Back, sign-out and anonymous control absence passed. Source post/photo/template/
ordinal/rating/XP/bookmark history was identical; no other client REST mutation or Storage write.

The first attempt hit an unrelated post-OTP profile-read 401. Subsequent authoring failures
were a combined iOS input label, a keyboard-covered send target (fixed with a keyboard-avoiding
viewport and real scroll), and a signed-in-only landmark mistakenly sought anonymously. All
five attempts' exact fixture accounts/rows/objects were independently audited absent. These
are local iOS Simulator/HTTP-fault results, not Android/hardware/cellular/moderation certification.
No schema/policy change, fresh pgTAP run or hosted deployment.

Evidence: `.context/reports-{regression-red,ios-complete}.log`,
`.context/reports-{jest,tsc,e2e}-keyboard-final.log`, `.context/reports-invariants.json`,
`.context/reports-cleanup-verified.json`, `.context/ios-gestures/1797620467543-23f743eefe/` and
inspected `.context/reports-acknowledged{,-preview}.png`.
