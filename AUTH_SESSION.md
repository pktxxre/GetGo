# Session restoration and sign-out

`SessionProvider` uses Supabase's `onAuthStateChange` as its single session source. The
installed SDK emits `INITIAL_SESSION` after reading persisted auth. A live event such as
`SIGNED_IN`, `SIGNED_OUT` or `TOKEN_REFRESHED` is also sufficient to finish restoration;
a later initial snapshot must not overwrite it. The provider no longer starts a competing
`getSession()` read. Imperative session reads elsewhere in the app are unchanged.

The callback is synchronous and never calls another auth method. Cleanup marks the effect
inactive and unsubscribes, so an already-queued callback cannot update an abandoned effect.
Same-account token refreshes still propagate the fresh session. There is no optimistic
session clearing or synthetic sign-in: the SDK's events remain authoritative. Initial
storage/refresh error handling still belongs to the SDK; this is not a new recovery UI.

## Verified-code profile recovery

Code verification and profile lookup are separate stages. A valid OTP is consumed once;
`verifyCode` returns its verified user ID for follow-up work, but **does not set session state**.
The provider's auth events remain the only session source. `AuthSheet` waits for the matching
event before checking that account's profile.

After verification, the code field is cleared/removed. An unavailable auth-user lookup, failed
profile read, or missing profile row shows **your code worked, but we couldn’t load your profile.
try again.** The explicit **retry profile** action repeats only the profile lookup — no OTP
verification, resend, automatic background retry or premature handle claim. Only a readable
profile whose handle is genuinely null advances to first-time handle entry; an existing handle
completes the original save/post/log intent without claiming another name.

`fetchMyHandle(expectedUid)` and `claimHandle(raw, expectedUid)` reject a different current
identity. The sheet preserves its expected anonymous-to-verified transition, but hides old
inputs and ignores late work on sign-out/another-account changes or after closing. Token
refresh for the same user preserves the flow. Synchronous operation guards coalesce taps;
in-flight inputs and email switching are disabled. No account is silently signed out to recover.

This fixes classification and recoverability of post-OTP reads. It does not claim to establish
or repair the cause of the previously intermittent local REST 401. Diagnostics distinguish
deliberately injected failures from upstream errors and retain only safe status/code/lifetime/
session-match metadata, not credentials, OTP values or auth response bodies.

`e2e/auth-profile.spec.ts` verifies first-time REST 401 and returning auth-user 503 recovery,
repeated explicit failures, no consumed-code replay, and the original save intent. A returning
browser profile is an exact SQL fixture prepared after real OTP acceptance, not fabricated auth.
`npm run test:ios:auth` instead signs the same actor in twice with two actual Mailpit codes,
claims its handle only the first time, and injects the two read failures through the loopback
proxy. See `NATIVE_QA.md` for native prerequisites and cleanup boundaries.

## Resuming unfinished onboarding (cold/restored session)

A user can verify a code and leave before claiming a handle. Their persisted session restores
later with `users.handle` still NULL. `/you` reads the handle for exactly the session's UID
(`fetchMyHandle(uid)`) and keeps the result keyed to that account:

- **readable NULL** → inline **you haven’t picked a handle yet — your quests need a byline.**
  plus an explicit **pick your handle** action. Nothing opens on its own.
- **failed read** → inline **couldn’t load your profile.** plus **retry profile**. A failure is
  never shown as an unclaimed handle, and the app does not retry by itself. (postgrest-js does
  transparently retry idempotent GETs on 503/520 — transport behaviour, not app logic.)

**pick your handle** opens `AuthSheet` with `resumeUid`. Resume mode is honoured only when it
equals the current session user; it starts at a fresh profile read (no email, no code, nothing
to replay), claims with that expected UID, and completes without a claim if the handle was set
elsewhere meanwhile. Closing it returns to the log rather than leaving `/you`. An account change
drops the prompt, the sheet and any late claim reply. No schema/policy change.

Verified 2026-12-18: **523 unit tests / 68 suites** (nine new; four `/you` regressions failed
against the old screen — `.context/you-resume-regression-red.log`), clean TypeScript, and
`e2e/you-resume.spec.ts` with real OTP + cold reload on mobile/desktop, plus a deliberately
injected REST 500 for the failed-read case. Wider browser run (core loop, sign-out, onboarding,
auth-profile): all passed. Logs: `.context/you-resume-{jest-final,tsc-final,e2e,e2e-wider}.log`.
Native (Maestro) coverage of this path was not run.

Settings mirrors this: **SIGNED IN AS** shows **no handle yet — your quests need a byline.** +
**pick your handle** (resume sheet in place; closing returns to settings), or **couldn’t load your
profile.** + **retry profile**. Its state is keyed by account. Four of five new regressions failed
against the previous screen (`.context/settings-profile-red.log`).

## A new post needs a handle (034)

`create_post` raises SQLSTATE **GG001** (`pick a handle before posting`) for a *new* post whose
author's `users.handle` is NULL. The check sits after the idempotent same-ID lookup, so a retry
of an already-committed post is never refused. The refusal happens before any insert: no post,
photo row, ordinal or XP. Saving is not gated — a bookmark has no byline.

Compose reads the handle for the session UID **before preparing or uploading** anything. NULL →
`AuthSheet resumeUid` (title **post it to your log**), then the post continues. A failed read
shows **couldn’t check your profile — give it another go.** and posts nothing. A confirmed handle
is remembered per account, so upload/RPC retries don't re-read it. If the server still returns
GG001 (`isHandleRequired`), compose opens the same resume sheet and replays the **same draft**
(same ID and uploaded paths). `PostRecoveryGate` does the same for a kept attempt. Either way, a
second refusal straight after a completed resume is an inline error, never sheet → post → sheet.

Verified 2026-12-18: **350 pgTAP / 30 files** (new `034_…_test.sql`; five older fixtures now give
their authors handles), `test:posts:db` race pass, **531 unit tests / 68 suites**, clean
TypeScript, **96/96 browser checks** (full suite), including `e2e/post-handle.spec.ts`. That
spec has a real cold resume with zero uploads before the claim. It also fakes one handle read
so the real database guard refuses, then checks the same post ID is replayed with one photo row
and 50 XP. Logs: `.context/post-handle-{migration,pgtap,race,jest-final,tsc-final,e2e,e2e-full}.log`.
Migration 034 is applied to local Supabase only.

## The intermittent post-OTP REST 401 (narrowed, not reproduced)

Seen once, natively, in run `1797619276332-36c4f228ee`: verify 200 → `/auth/v1/user` 200 →
`GET /rest/v1/users` **401** → a later read 200. Findings (2026-12-18):

- **Not permissions:** `users` is `grant select … to anon, authenticated`; RLS refusals are 403.
- **Not the gateway:** local Kong passes a request with no `apikey` header (200). A malformed
  bearer returns PostgREST `PGRST301`; an expired one `PGRST303`. So the 401 was PostgREST
  rejecting the **bearer JWT itself**. The old trace did not keep that body/code.
- **Not a leftover session:** the run before it passed and signed out normally. (The 403
  `42501` analytics writes at the start of later runs are a separate harness artifact: failed
  runs left a session for an account their cleanup then deleted.)
- **Not reproduced on web:** 20 consecutive real OTP sign-ins (temporary probe, now removed)
  saw zero REST 401s.

Native proxies (`auth-profile`, `reports`, now `handle-resume`) record the PostgREST code,
whether the bearer was a user JWT and whether `apikey` was present. The next occurrence will
name its exact cause. The product already treats it as a recoverable profile error with an
explicit retry, never a bad code.

## Sign-out failures

The SDK may return `{ error }` rather than rejecting. The provider now throws that error to
the caller. Settings keeps the identity on screen, shows **couldn’t sign out — give it another
go.**, and offers the same sign-out action again. While an account action is pending, duplicate
taps and simultaneous account deletion/sign-out are blocked by a synchronous guard and
disabled controls. The in-flight label is **signing out…**, with a stable accessible action
name of **sign out**.

Settings' account content is keyed by user ID, not token or route. Switching accounts drops
the previous handle, deletion confirmation, busy state and errors immediately; a late UI
response from an abandoned account/page cannot navigate the current one or display its error.
Token refresh does not remount this state. Cold settings links wait for restoration before
redirecting a signed-out viewer. The ordinary signed-out event also redirects from settings.

Logout scope is unchanged (the SDK's existing default/global scope). No silent fallback to
local-only logout was added. An uncertain or offline sign-out can therefore remain signed in
locally until retry; it must not be presented as completed. No pending-post reminders are
erased by sign-out. The account-deletion RPC/teardown contract and backend policies are unchanged.

## Verification

`__tests__/session-provider.test.tsx` controls auth event order and the old deferred startup
read. Eight checks failed against the old provider: restoration completion, stale read/event
ordering and ignored sign-out errors. The passing suite also checks refresh/account transitions,
subscription cleanup and OTP argument/error behavior. Settings tests check retry, double taps,
mutually exclusive account actions, account changes, leaving mid-request and cold restoration.

`e2e/sign-out.spec.ts` uses real local OTP onboarding and Supabase. It aborts logout before
the server receives it, or sends the real request and drops its successful reply. The UI
must remain in settings with the inline retry, then a real retry must clear persisted auth,
return to the feed and stay signed out after cold navigation. Both mobile and desktop run
each case. Only test-owned fixtures are cleaned; no reset or hosted backend is used.

Native auth-transition QA remains separate. Browser viewport coverage is not native proof.

Verified 2026-12-12: **394 unit tests / 56 suites**, **46 browser checks**, clean TypeScript.
Evidence: `.context/auth-lifecycle-{before,jest,tsc,e2e}.log` and inspected retry screenshot
`.context/sign-out-retry.png`. No SQL changed; pgTAP was not rerun (prior 301-test DB result).


Verified 2026-12-18 (verified-code/profile recovery): **514 unit tests / 68 suites**, clean
TypeScript, **12 fresh-export browser checks** (four new/returning recovery/save-intent cases
plus eight existing core-loop cases) and the complete native mode passed. Native used two
real Mailpit codes for the same actor: one verification each, one first-time handle claim,
zero returning claims. Both marked read outages recovered without code replay; final sign-out,
unchanged source history and no viewer posts/saves passed. All three native attempts' exact
fixtures were independently audited absent. No unexpected upstream REST 401 occurred in the
complete run; controlled failures do not establish the older intermittent 401's cause.

Earlier native authoring failures sent no retry request on the first new-driver tap, or left
the returning code field empty (zero returning verify requests). Settled/enabled read-only
retry and actual code-value/button guards now distinguish those from backend failures. Only
focus/read actions may retry unchanged taps; OTP verification stays one explicit press.

Evidence: `.context/auth-profile-{regression-red,jest-final,tsc-final,e2e}.log`,
`.context/auth-profile-ios-{initial,settled,focused}.log`, `.context/auth-profile-invariants.json`,
`.context/auth-profile-cleanup-verified.json`, `.context/ios-gestures/1797622044909-f79ba69026/`
and inspected `.context/auth-profile-retry{,-preview}.png`. No schema/policy/dependency change,
fresh pgTAP, hosted deployment or physical-device certification. Cold unfinished-profile resume
is a separate gap from this in-memory sheet's retry.
