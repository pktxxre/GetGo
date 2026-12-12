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
