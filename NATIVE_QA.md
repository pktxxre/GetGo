# Native iOS QA

## Repeatable gesture regression

`npm run test:ios:gestures` drives real iOS Simulator touch events through Maestro. It is not
a browser viewport, a component callback test, or a physical-device certification.

Prerequisites:

- Xcode and an installed iOS simulator runtime.
- A dedicated, **already booted** test simulator with a matching SDK 57 Expo Go installed.
  Open this project in Expo Go once and dismiss its first-run education/developer menu.
- [Maestro CLI](https://docs.maestro.dev/maestro-cli/how-to-install-maestro-cli) and Java 17+.
  The standard install is sufficient; nothing needs to be added to the app binary.
- Docker and the workspace's local Supabase stack running, with migrations applied. The active
  `EXPO_PUBLIC_SUPABASE_URL` must be `http://127.0.0.1:54321` or its `localhost` equivalent.
- Ports **8084** (isolated Metro) and **8092** (synthetic fixture photos) free.

```sh
xcrun simctl list devices available
# Boot only the dedicated test simulator, then supply its UUID explicitly:
GETGO_IOS_UDID=<test-simulator-uuid> npm run test:ios:gestures
```

If Maestro is outside PATH, set `MAESTRO_BIN` to its executable. Set `JAVA_HOME` for a
non-default JDK. The runner disables Maestro CLI analytics for its child processes.

The runner refuses hosted backends and requires an explicit booted simulator; it never chooses
another agent's phone or automatically downloads runtimes. It starts fresh Metro with the
validated local backend, serves synthetic photo pixels on loopback, and creates six uniquely
identified local fixture quests. These are **test fixtures**, never launch catalog content.

The flow verifies:

- Tab taps and native horizontal swipes agree on the selected tab.
- Quest swipes reach the fourth page, beyond the initial mounted neighbours.
- The first page is no longer visible after paging away (mount-window internals remain
  separately covered by the component tests).
- A downward scroll midway through the article keeps the sheet open.
- A downward drag after returning to the top dismisses the sheet to the feed.

Reports, command traces and screenshots go to `.context/ios-gestures/<run>/`. The runner
records its fixture IDs, removes only those users/posts/templates in `finally`, and stops
its own servers. It does not reset local data, publish anything, or apply hosted migrations.
As with any local process, a hard kill or machine crash can prevent teardown; use the recorded
fixture IDs for exact cleanup, never broad `native-*` deletes.

Expo Go's floating developer button may obscure the app's settings control. This is debug
chrome, not the GetGo release UI. Dismiss its menu before running flows; use a settings deep
link if necessary during manual QA. Do not change product spacing to accommodate that button.

For unstyled text actions, Maestro may see a full-width accessibility frame even though only
the painted label responds to its coordinate tap. In this pass, settings' sign-out worked
with `tapOn: { text: sign out, point: "10%, 50%" }`, but not a center tap on the blank part of
that frame. Keep that distinction in exploratory test selectors; physical touch targets and
VoiceOver activation remain part of hardware QA.

## Auth regression: cold `/you`

A session is not the end of first-time onboarding: Supabase emits it immediately after OTP
verification, before `AuthSheet` checks/claims a handle. `/you` must keep that same sheet
mounted until `onAuthed` fires. The handle lookup is refreshed afterward; stale pre-claim
responses must not overwrite the chosen name. Existing persisted sessions must not start a
new sign-in flow while restoration is pending.

Automated coverage: `__tests__/you-onboarding.test.tsx` and `e2e/onboarding.spec.ts` (real local
OTP + database + reload, at both browser sizes). Native recheck: open
`exp://127.0.0.1:8083/--/you`, enter a test email/code, claim a handle, verify the log's title
and the stored `users.handle`. Codes are captured by local Mailpit; never use a fixed OTP.

## Native photo/keyboard pass

Use the real iOS library picker, not injected `PhotoInput` values:

1. Import a large image and an orientation-tagged HEIC into the dedicated simulator with
   `xcrun simctl addmedia <uuid> <fixture-files>`. To generate the synthetic noisy fixtures
   used in this pass (2400×1600 PNG and HEIC tagged EXIF orientation 6):

   ```sh
   xcrun swift scripts/make-native-media.swift
   xcrun simctl addmedia <uuid> .context/native-qa/large-landscape.png .context/native-qa/rotated-portrait.heic
   ```
2. Choose the HEIC, confirm the editor crop, and check its portrait orientation. Distinct test
   corner colours make unintended rotation/mirroring visible.
3. Scroll to the quest name and caption, type into both, and keep the keyboard open. The
   action bar must remain above it and usable. Native multiline accessibility text includes
   its placeholder/value, so Maestro selectors should use `caption.*`, not exact `caption`.
4. Post, load the detail photograph, and inspect actual Storage bytes and `post_photos`
   dimensions. JPEG payload must be <500,000 bytes and its long edge ≤1600px. Verify one post,
   one photo and one XP award per successful intent.
5. Repeat for the large PNG; test retry and abandonment with interrupted networking on real
   hardware before release. See `PHOTO_POSTING.md` for conservative cleanup semantics.
6. After a post request loses its response, terminate/relaunch the app and enter `post` while
   signed into the same account. The kept-attempt screen must show the original text/privacy;
   **check post** must reuse its ID/upload and persist one post/photo/XP award. Also test a
   request interrupted before commit. This durable-recovery feature was added 2026-12-09;
   its browser reload checks passed, but the native pass below predates it.

Keyboard handling uses the standard
[KeyboardAvoidingView](https://reactnative.dev/docs/keyboardavoidingview) and
[ScrollView keyboard insets/dismissal](https://reactnative.dev/docs/scrollview).
The action bar is a flex sibling of the scroll area, not absolutely positioned: absolute
`bottom: 0` ignores the avoiding view's padding and remains covered by the keyboard.

## Limits

Simulator gestures and HEIC library decoding exercise native code, but do **not** establish
physical camera behavior, device memory/performance, Android behavior, cellular/airplane-mode
recovery, hosted SMTP delivery, release-build permissions, or TestFlight readiness. Keep those
as separate release checks in `TESTFLIGHT.md`. No native dependency/debug bridge was added.

## Verified pass — 2026-12-06

Environment: dedicated iPhone 17 Pro simulator, iOS 26.3, Expo Go 57.0.9 / SDK 57,
Maestro 2.13.0, local Supabase. Native code and the real library picker were used; network
responses were not stubbed for these native photo/auth checks.

| Source fixture | Source bytes | Stored JPEG bytes | Stored dimensions |
| --- | ---: | ---: | --- |
| HEIC, EXIF orientation 6 | 3,943,123 | 388,487 | 899×900 |
| PNG landscape | 10,069,417 | 442,569 | 1206×804 |

These are **whole picker → crop/editor → preparation → upload** measurements, not isolated
encoder benchmarks. Storage payloads were downloaded and their JPEG signatures, byte lengths
and dimensions checked. Corner pixels confirmed the intended orientations. Each post had
exactly one photo row and one 50-XP award. Both were submitted with the software keyboard open
and the action button above it.

The cold-log signup bug was reproduced natively before the fix (session present, handle null,
handle step missing) and rechecked afterward through claiming a handle and opening the log.
Jest: **289 tests / 46 suites**. Production-export browser suite: **18/18**. TypeScript clean.
No schema changed in this pass; prior pgTAP results are not presented as a fresh run here.

Evidence: `.context/native-qa/` (native auth, picker, keyboard screenshots, upload measurements,
unit/browser logs) and `.context/ios-gestures/1796587732188-882170d71a/` (repeatable gesture
runner). Initial exploratory selector/timing failures remain recorded; only the completed
fixed flows are counted above. Reports may contain local test-session details; do not publish
them unreviewed.

Teardown removed the two photo uploads via the local Storage API before deleting their exact
test account and fixture IDs. Both gesture-run fixture manifests were checked empty afterward.
The dedicated QA simulator was shut down and this pass's Metro/image servers stopped; the
local Supabase stack was left running. Cleanup log: `.context/native-qa/cleanup.log`.
