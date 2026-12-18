# Native iOS QA

## Repeatable gesture regression

`npm run test:ios:gestures` drives real iOS Simulator touch events through Maestro, including
cold-log onboarding and bookmark-manager return navigation. It is not a browser viewport,
a component callback test, or a physical-device certification.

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
# To iterate only on auth/log/manager navigation, without repeating the feed carousel:
GETGO_IOS_UDID=<test-simulator-uuid> npm run test:ios:log
```

If Maestro is outside PATH, set `MAESTRO_BIN` to its executable. Set `JAVA_HOME` for a
non-default JDK. The runner disables Maestro CLI analytics for its child processes.

The runner refuses hosted backends and requires an explicit booted simulator; it never chooses
another agent's phone or automatically downloads runtimes. It starts fresh Metro with the
validated local backend, serves synthetic photo pixels on loopback, and creates six uniquely
identified local fixture quests. It then signs up a unique local test account through the
actual email-code UI and claims its handle. The code is read from that account's Mailpit
message, never hard-coded or minted through an admin API. These are **test fixtures**, never
launch catalog content. A leftover session in the dedicated simulator is signed out first;
Expo Go's app data and keychain are never cleared.

The flow verifies:

- Tab taps and native horizontal swipes agree on the selected tab.
- Quest swipes reach the fourth page, beyond the initial mounted neighbours.
- The first page is no longer visible after paging away (mount-window internals remain
  separately covered by the component tests).
- A downward scroll midway through the article keeps the sheet open.
- A downward drag after returning to the top dismisses the sheet to the feed.
- Cold `/you` sign-in keeps the handle step mounted after OTP creates the session, and the
  chosen handle is both visible and persisted in the local database.
- Terminating/reopening Expo Go restores that account's log without another auth prompt.
- Swiping to **saved** selects the correct tab and shows its saved grid.
- The manager lists both visible-source saves and metadata-only bookmarks with no source
  post. Cancel leaves the bookmark intact; a confirmed removal targets one row.
- All 33 bookmarks are reachable across the 30-row boundary (32 remain after removal).
- Back from the manager and from a saved quest retains the selected saved tab, refreshes the
  grid after removal, and still allows an ordinary foreground tab swipe.
- Sign-out makes a subsequent `/you` visit ask for identity again.

After the UI flow, SQL checks verify the removed bookmark ID is absent, every other bookmark
and original saved date is unchanged, and source posts/photos/ordinals/XP are unchanged. SQL
is used for fixture setup, verification and exact cleanup only; app actions use ordinary auth
and RLS. The three log flows live in `.maestro/log-*.yaml`; `quest-gestures.yaml` keeps the
original native feed/carousel regression.

Reports, command traces and screenshots go to `.context/ios-gestures/<run>/`. The runner
records its fixture IDs (including the signed-in account), removes only those users/posts/
templates/bookmarks and identified account analytics rows in `finally`, and stops its own
servers. Per-flow logs, `state-checks.log` and `cleanup.log` distinguish UI, database and cleanup
outcomes. It does not reset local data, publish anything, or apply hosted migrations.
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

The quest sheet is a full-screen transparent modal on iOS. Its back chip must keep the **whole
hit target**, including top hit slop, below the status-bar safe inset. The photograph may extend
behind the status bar, but a chip whose center sits there can look visible while iOS intercepts
its tap. The zero-inset web layout retains the original 32pt position. The native log flow taps
the chip's center after opening a saved quest, then checks the selected saved tab on return.

## Repeatable cold handle resume

```sh
GETGO_IOS_UDID=<dedicated-booted-simulator-uuid> npm run test:ios:handle
```

Local-only, proxy **8094**. One real Mailpit code is verified, then the sheet is closed at the
handle step, so the session persists with `users.handle` NULL. Cold compose: pick a photo, tap
**post it**. The resume sheet (no email/code fields) must open with **zero Storage writes and
zero `create_post` calls**, and the draft must survive closing it. Cold `/you`: the harness
arms exactly one marked REST **500** on the handle read (not 503, which postgrest-js retries
by itself). The screen must say **couldn’t load your profile.**, not offer a handle. An explicit
**retry profile** then finds the NULL handle, and **pick your handle** claims it once with no
code replay. No posts are created. A real sign-out ends the run, with exact cleanup as usual.

**Verified 2026-12-18:** passed first attempt on **GetGo Zagreb QA / SDK 57 Expo Go**, 512 MB
driver heap: `.context/ios-gestures/1797623915353-4038486f2e/`, log
`.context/handle-resume-ios-complete.log`. Counts: 1 send, 1 verify, 1 claim, 1 injected 500,
**0 Storage writes, 0 `create_post`**. Exact cleanup passed; no native/stale accounts or orphan
Storage objects remain from this run. Inspected `.context/handle-resume-ios-{compose-sheet,log-error,log-missing,claimed}.png`.

## Repeatable verified-code/profile recovery

```sh
GETGO_IOS_UDID=<dedicated-booted-simulator-uuid> npm run test:ios:auth
```

This local-only mode uses the actual email/code/handle UI and proxy **8093**. After the first
real successful OTP reply, own handle reads return a marked synthetic HTTP 401. The surface
must say the code worked, expose profile retry, and contain neither the consumed code field
nor premature handle entry. Only after the harness ends the outage does an actual retry read
the null handle, claim it once, and open the original empty log.

The same actor signs out and requests a second real code. Mailpit message IDs already consumed
by this process are excluded; no stale-code replay or admin minting. This time its auth-user
lookup returns marked HTTP 503 after acceptance. Retry must read the existing handle, open the
log and issue no handle PATCH. Each sign-in sends/verifies exactly one code. Source posts/
photos/templates/ordinals/XP remain identical; the viewer creates no posts or saves. A final
real sign-out completes the flow. Faults affect read transport only; real successful auth
responses and normal app session events are never fabricated.

The proxy records the verified actor UUID early for exact failed-onboarding cleanup, request
method/path/status and safe upstream error/expiry/session-match metadata. The proxy does not
persist OTPs/JWTs/auth bodies; Maestro artifacts can contain local code-entry screens and must
remain in ignored `.context/`, not be published. Synthetic errors are marked and cannot be cited as
the cause of natural 401s. Only the dedicated simulator is used; no app/keychain/library reset,
backend restart, schema/policy change or hosted write. Reports/state/cleanup logs use the usual
per-run artifact directory. These are simulator/read-outage checks, not device/Android/cellular
certification or pgTAP RLS tests. See `AUTH_SESSION.md` for identity and retry contracts.

**Verified 2026-12-18:** the complete mode passed on **GetGo Zagreb QA / iOS 26.3 / SDK 57
Expo Go**, with the 512 MB native driver heap. Same real actor, two fresh codes and exactly
one verification each. Marked first-time profile REST 401 recovered to one initial handle
claim; marked returning auth-user 503 recovered to its existing handle without another claim.
Both opened the original empty log; final sign-out passed. Source posts/photos/templates/
ordinals/XP were identical, with no viewer posts/saves or other client REST/Storage writes.
**514 full-suite unit tests / 68 suites**, clean TypeScript and **12 fresh-export browser checks**
also passed (four targeted recovery cases plus eight existing core-loop checks).

Initial native attempts were diagnostic, not successful runs: `285def5bfb` passed acceptance/
profile error but the first new-driver retry tap sent nothing; `0239d9fce5` completed first-time
recovery, then typed no returning code and sent zero returning verify requests. Read-only
retries now settle/check enabled state; code entry can repeat only focus, asserts the actual
value/enabled button, then verifies once. Shared log claim gets that input guard too. Returning
code requests now have a separate case log label. No forced/JS tap, admin session or app hook.

Exact cleanup was independently audited for **all three manifests**, including failed runs.
Own servers stopped, dedicated simulator shut down, local Supabase left up. No disk cleanup,
reset, volume deletion, hosted write or fresh pgTAP (no SQL change). No unexpected upstream
REST 401 occurred in the complete run; injected read failures do not diagnose the prior natural
401 cause. Evidence: `.context/auth-profile-ios-{initial,settled,focused}.log`,
`.context/auth-profile-{regression-red,jest-final,tsc-final,e2e}.log`,
`.context/auth-profile-invariants.json`, `.context/auth-profile-cleanup-verified.{json,log}`,
`.context/ios-gestures/1797622044909-f79ba69026/` and inspected
`.context/auth-profile-retry{,-preview}.png` (final returning-user fault).

## Repeatable report-sheet lifecycle

```sh
GETGO_IOS_UDID=<dedicated-booted-simulator-uuid> npm run test:ios:reports
```

This focused local-only mode reuses cold OTP/handle and proxy port **8093**; it does not run the
unrelated upload/location/block matrices. Two source quests cover **before** and **after** a
real report INSERT. The UI selects a reason and cancels without sending, reopens a clean form,
enters a synthetic note using the native keyboard, scrolls normally and sends once. A 503
prevents forwarding or withholds a real successful reply. Explicit retry preserves the same
post/reporter/reason/note. Before-commit retry acknowledges success; after-commit retry surfaces
the real duplicate error. A deliberate third send with different content also surfaces duplicate.

The first report's ID/date/reason/note must stay identical. Reporting must not hide/remove the
quest or change source posts/photos/templates/ordinals/ratings/XP or the exact bookmark/date.
Actual Back closes the report and returns from quest detail; sign-out and a cold anonymous
quest visit expose no report controls or prior note. Source quests remain readable.

The bounded trace records method/path/status, known synthetic report arguments, safe backend
error codes and exact report snapshots — never auth headers/bodies or arbitrary query tokens.
Only fixture setup/read-only verification uses SQL; tested INSERTs use normal app auth/RLS.
Existing exact account/post/template teardown cascades these owned reports and bookmarks.
No database reset, role/policy change, media/library reset, moderator action or hosted write.
Run heavy suites sequentially with the bounded Maestro heap as described above. Simulator
HTTP-failure checks are not physical-device/Android/cellular certification or pgTAP RLS tests.
See `REPORTS.md` for the form contract and unit/browser coverage.

**Verified 2026-12-18:** complete mode passed on **GetGo Zagreb QA / iOS 26.3 / SDK 57 Expo Go**,
with the 512 MB Maestro heap. Six report requests left two immutable originals: before-commit
**503/201/409**, after-commit **503/409/409**. Cancel/reopen, actual native keyboard note entry,
ordinary margin scroll/send, explicit retries, changed-content duplicates, report/quest Back,
sign-out and cold anonymous source/no-report-controls passed. Exact source history and bookmark
ID/date stayed identical. The saved trace also proves zero other client REST mutations or
Storage writes. **501 full-suite unit tests / 67 suites**, clean TypeScript and **4 fresh-export
browser report cases** passed again after the keyboard viewport fix. No SQL change/fresh pgTAP.

Earlier attempts retain diagnostic evidence: the first verified OTP but hit a 401 reading the
handle profile (no report reached); the second reached cancel/reopen but used an exact input
label instead of iOS's combined label/placeholder (no INSERT); the third typed a character by
tapping a send accessibility frame under the keyboard (no INSERT). A keyboard-avoiding viewport,
real margin scroll and settled-screen waits now keep the action reachable; no forced/JS tap or
hideKeyboard. The fourth passed both full report matrices/Back/sign-out, then sought the signed-
in-only redo button as an anonymous landmark. The corrected anonymous test reaches the actual
reception footer. The fifth complete mode passed. Do not describe these authoring failures as
lost server writes or claim the intermittent auth failure was fixed by report changes.

Independent cleanup covers **all five** exact fixture manifests, including the partial pass:
accounts/mirrors/posts/photos/templates/bookmarks/reports/ratings/XP/account analytics/Storage
objects absent. Own servers stopped, dedicated simulator shut down, local Supabase left up.
No disk cleanup, app/library/keychain reset, Docker volume deletion or hosted write.
Evidence: `.context/reports-ios-{initial,retry,selectors,keyboard,complete}.log`,
`.context/reports-{jest,tsc,e2e}-keyboard-final.log`, `.context/reports-invariants.json`,
`.context/reports-cleanup-verified.{json,log}`, `.context/ios-gestures/1797620467543-23f743eefe/`
and inspected `.context/reports-acknowledged{,-preview}.png`.

## Repeatable optional compose location

```sh
GETGO_IOS_UDID=<dedicated-booted-simulator-uuid> npm run test:ios:location
```

This focused mode reuses cold OTP/handle, the real picker/editor and JPEG encoder, local-only
backend guards and post proxy on **8093**. Three actual private posts cover system permission
denial, foreground grant, and clearing a captured location. Each form opens without a location
prompt; only tapping **add location** asks. Denial must leave posting usable with null geography
and label. Grant must store the exact simulated (51.5,-0.07) coordinates and actual optional
geocoder label. The cleared case must store neither coordinates nor label.

Only Expo Go's foreground-location permission on the explicitly selected test simulator is
reset between denial and grant. `simctl location` supplies a fixed test point to real Core
Location. No mock GPS, forced native geocoder failure, product test hook or synthetic successful
RPC response. Native geocoder availability/labels depend on the OS/service: record what it
actually returns. Unit checks deterministically cover geocoder rejection/empty results and
blank-field fallback; real browser posts cover Expo's unsupported web geocoder.

The harness verifies geography and label against the actual RPC arguments, one upload/photo/
post/50-XP award per case, original downloaded JPEG hashes, zero app Storage DELETEs and exact
source posts/photos/templates/ordinals/XP/bookmarks unchanged. Teardown deletes only its own
uploaded bytes through the authenticated Storage API, then its exact fixture accounts/rows.
It clears simulated location and resets only that host's foreground-location permission;
app/keychain/photo-library data and unrelated users are untouched. Per-case screenshots,
`location-checks.log`, state and cleanup logs use the existing native artifact directory.

Run heavy suites sequentially on this Mac and use `JAVA_TOOL_OPTIONS=-Xmx512m` if needed for
the Maestro driver. These simulator results do not certify real GPS/camera, cellular loss,
Android or large-list performance, and do not replace pgTAP RLS coverage.

**Verified 2026-12-18:** complete first native run passed on **GetGo Zagreb QA / iOS 26.3 /
SDK 57 Expo Go**, `JAVA_TOOL_OPTIONS=-Xmx512m`. The denied and cleared posts stored null
coordinates/label; grant stored (51.5,-0.07) with actual native geocoder label **Southwark**.
All three were private, with one upload/RPC/photo/50-XP award each (150 XP total). Each actual
JPEG was **442,569 bytes, 1206×804**, and downloaded SHA-256 matched its upload. Source history
snapshots stayed identical; no app Storage DELETE. Native geocoding succeeded: do not describe
this as forced native geocoder-outage coverage.

**498 full-suite unit tests / 67 suites**, clean TypeScript and **4 fresh-export compose-location
browser checks** also passed. Two regressions were red before the fixes: stale browser capture
options and blank-field area fallback. No SQL/policy/dependency change or fresh pgTAP. Exact
native fixture identities/rows/objects were independently audited absent. Own servers stopped,
dedicated simulator shut down, local Supabase left running. No disk cleanup/reset/volume deletion
or hosted write; synthetic Photos inputs and OS-managed cache were not broadly cleared.

Evidence: `.context/compose-location-{regression-red,jest-final,tsc-final,e2e,ios-initial}.log`,
`.context/compose-location-measurements.json`, `.context/compose-location-cleanup-verified.json`,
`.context/ios-gestures/1797618444366-4cb5a52de5/` and inspected
`.context/compose-location-granted{,-preview}.png` (synthetic QA photo).

## Repeatable Nearby permission and location lifecycle

```sh
GETGO_IOS_UDID=<dedicated-booted-simulator-uuid> npm run test:ios:nearby
```

This focused mode shares the local-only backend, cold OTP/handle and dedicated simulator
guards above, plus free proxy port **8093**. It seeds geography only on its six synthetic
fixture posts. The app uses real Core Location and real foreground permission dialogs; no
mocked GPS API, product test hook, fabricated RPC reply or automatic permission grant.

It resets **only foreground-location permission for Expo Go on the explicitly selected test
simulator**, then supplies a fixed London location using `simctl location`. Actual UI denies
the system prompt, checks the inline state and reachable tabs, opens a time-feed quest and
returns without a Nearby request or another permission dialog. A second permission-only reset
allows the UI to accept a real foreground grant. The proxy now returns HTTP 503 for Nearby
reads, not a location denial. After moving the simulated device, **try again** must reuse the
original coordinates and order. A quest visit/Back must refresh at that same origin. Only
**update location** may use the moved coordinates and return the new nearest fixture first.
After real sign-out, cold home must not request Nearby or location automatically.

SQL compares exact source posts/photos/templates/ordinals/XP and viewer bookmarks before/after.
The proxy records bounded method/path/status and whitelisted Nearby arguments/result IDs,
never auth headers/bodies or arbitrary query tokens. Teardown removes exact fixture identities
and templates, clears the test location and leaves that host's foreground-location permission
reset. No app, keychain, photo library, other simulator or backend reset is performed.

Run heavy browser/export, unit and native suites sequentially on a memory/disk-constrained Mac.
`JAVA_TOOL_OPTIONS=-Xmx512m` bounds the Maestro driver's heap when needed; it does not change the
app. Reports, screenshots and state/cleanup logs use the same per-run directory above. These
are iOS Simulator/HTTP-fault checks, not Android, physical GPS/cellular or large-grid performance
certification, and not a replacement for pgTAP RLS tests.

**Verified 2026-12-17:** complete mode passed on **GetGo Zagreb QA / iOS 26.3 / SDK 57 Expo Go**,
with the bounded 512 MB Java heap. Real denial/retry and denied quest return sent no Nearby
RPC. After actual foreground opt-in and a first-read 503, moved-device retry/quest return kept
(51.5,-0.1) and fixture 0 first; explicit update used (51.5,-0.2), fixture 5 first. Sign-out and
cold home remained location-lazy. Exact history snapshots stayed unchanged. **488 full-suite
unit tests / 66 suites**, clean TypeScript and **4 fresh-export Nearby browser checks** also
passed. No SQL change or fresh pgTAP run. Browser checks additionally count actual GPS calls.

The first native attempt was intentionally stopped during startup under disk pressure before
OTP/account creation, with fixture teardown passing. One overlapping unit run also had a
saved-quest retry-test failure; its isolated full-suite rerun passed without unrelated changes.
Completed simulator logs only were losslessly compressed and byte-verified (50 logs,
519,557,275 bytes recovered); no screenshots/traces, app data or Docker volumes were removed.
Both native attempts' exact account/row/object cleanup was independently audited. Own servers
stopped, dedicated simulator shut down, local Supabase left running. Evidence:
`.context/native-nearby-{ios-initial,ios-isolated,e2e,cleanup-verified}.log`,
`.context/native-nearby-jest-isolated.log`, `.context/native-nearby-invariants.json`,
`.context/native-nearby-cleanup-verified.json`,
`.context/ios-gestures/1797535569975-52be381079/` and inspected
`.context/native-nearby-updated{,-preview}.png` (synthetic fixtures).

## Repeatable profile and blocked-account lifecycle

```sh
GETGO_IOS_UDID=<dedicated-booted-simulator-uuid> npm run test:ios:blocks
```

This separate focused mode reuses cold OTP/handle onboarding, the explicit simulator and
local-backend guards above. It needs **8093** free for a loopback-only proxy. Only the child
Metro's backend URL changes; `.env`, hosted settings and app code are untouched. It does not
rerun the unrelated photo or bookmark scenarios, reset app data, or mint an admin session.

The app opens a real quest byline, visits its author, cancels and confirms a block, then opens
the blocked manager from that profile. For both **before** and **after** commit, the proxy
withholds the first unblock acknowledgement behind HTTP 503. Cancel must send no DELETE;
uncertainty must retain the row and hide **keep blocked**; retry must preserve both exact
owner/target filters. After the row disappears, real Back returns to the mounted profile.
Its preference GET is unavailable: the known block must remain, with explicit retry and no
false empty author or restored grid. A successful explicit preference retry restores the six
fixture posts; visiting a quest and returning checks native focus freshness again.

A separate 31-account synthetic list is reached through actual settings. Remove one earlier
row, exhaust a continuation GET outage, retain the list, retry the same UUID cursor and reach
the last account. Other block IDs and original dates must remain unchanged. Sign-out then
cold-opens `/blocked`, `/settings` and `/you`: no previous names or management actions may
remain; only `/you` asks for identity.

SQL is fixture setup, read-only verification and exact cleanup, never the tested mutation.
Source posts/photos/ordinals/saves/XP must remain byte-for-byte unchanged. Every extra fixture
identity is recorded before setup and included in the runner's exact teardown, even on failure.
The bounded trace stores method, pathname, block filters/statuses and returned author-post
IDs, never authorization, JWTs, auth bodies or arbitrary query tokens. This is native simulator
HTTP-failure coverage, not physical-device/cellular/performance certification or a substitute
for pgTAP RLS tests. Per-case traces, screenshots, state and cleanup logs use the same output
directory contract as the other native modes.

**Verified 2026-12-15:** the full mode passed on **GetGo Zagreb QA / iOS 26.3 / SDK 57 Expo Go**.
Both lost-acknowledgement cases, known-block preference outages, actual quest/profile return,
31-account continuation outage/retry, settings return, sign-out and cold-link guards passed.
Exact SQL snapshots preserved source posts/photos/ordinals/saves/XP and every other block/date.
The saved trace also proves all six post IDs returned after the successful unblock retry while
the failed preference read still kept that profile grid hidden. No product fix was needed.

Also passed **47 focused unit tests / 4 suites**, TypeScript and script syntax checks. No fresh
browser/pgTAP run or schema/dependency change. Independent cleanup found all **33 exact fixture
identities** and associated rows/objects absent. Own servers stopped, dedicated simulator shut
down, local Supabase left up. No app/library reset, disk cleanup or Docker volume deletion.

Evidence: `.context/native-blocks-{unit,tsc,ios-initial}.log`,
`.context/native-blocks-{invariants,cleanup-verified}.json`,
`.context/ios-gestures/1797293242950-932e863601/` and inspected
`.context/native-blocks-profile-restored{,-preview}.png` (synthetic fixture photos).

## Repeatable author post removal

```sh
GETGO_IOS_UDID=<dedicated-booted-simulator-uuid> npm run test:ios:removal
```

This focused mode shares the post-recovery prerequisites and loopback proxy on **8093**. It
uses actual cold OTP/handle, the iOS picker/editor, JPEG encoder, redo form and post/removal
RPCs. Two cases cover **public/after removal commit** and **private/before commit**. A 503
withholds the response or prevents forwarding; it never fabricates success. This is not a
four-way privacy/fault matrix, socket/cellular interruption, or physical-camera certification.

The run first checks another author's detail has no removal action. Each real redo completion
then goes through log → detail → remove → cancel, with zero removal requests, before its first
confirmed action. After a lost reply the inline error retains explicit retry, but no **keep it**
action that could imply undo. Retry must send the exact original ID, preserve an existing
tombstone timestamp and return to an empty log. Cold owner links must be not found. After
sign-out, both removed links must also be not found, with no foreign-owner removal controls.

SQL only seeds fixtures and verifies history/cleanup; the tested creation/removal writes are
ordinary native app actions. Source ordinal 1 and real redo ordinals 2/3, all three completions,
post fields except `deleted_at`, templates, the exact bookmark/date, a public-post rating,
photos and append-only XP must remain unchanged. Downloaded JPEGs must still match the upload
digest after soft deletion. Both same-template completions share one existing 50-XP award;
delete/repost must not mint another. The app sends no Storage DELETE; the harness removes only
its own media through the owned Storage API at teardown, then deletes exact fixture actors.

Per-case command traces, snapshots and screenshots, `removal-history-checks.log`, state checks
and cleanup use the normal native output directory. The proxy stores only bounded safe
transport metadata, exact test RPCs/paths, backend error codes, token-match booleans and numeric
remaining lifetimes — never authorization, JWT payloads, auth bodies or query tokens. See
`POST_REMOVAL.md` for the cancellation, soft-deletion and public-photo-link contract.

**Verified 2026-12-16:** both paired cases passed on **GetGo Zagreb QA / iOS 26.3 / SDK 57
Expo Go**, including sign-out and anonymous cold links. Each actual redo JPEG was **442,569
bytes, 1206×804** and still matched its upload SHA-256 after soft deletion. Two creates/uploads,
four exact-ID removal requests, zero app Storage DELETEs, three retained completions with
ordinals 1/2/3 and a single template-scoped 50-XP award. Exact source/bookmark/rating/photo/XP
history and first tombstone time survived. Cancellation's misleading **keep it** action after
an uncertain removal was fixed; the initial pre-send cancellation remains available.

Also passed **486 unit tests / 66 suites**, clean TypeScript and **4 fresh-export browser
removal checks**. No SQL/XP-policy change or fresh pgTAP run. Independent cleanup proved all
six run manifests empty for exact accounts/posts/photos/templates/saves/ratings/XP/objects;
own servers stopped, dedicated simulator shut down, local Supabase left up. No data reset,
volume deletion, new dependency, app/library clearing or hosted write.

Final evidence: `.context/native-removal-{jest-final,tsc-final,e2e-final,ios-settled}.log`,
`.context/native-removal-{measurements,cleanup-verified}.json`,
`.context/ios-gestures/1797446533036-008f12e12f/`, and inspected
`.context/native-removal-empty-log{,-preview}.png`. Failed-run artifacts retain the onboarding
401, missing keyboard-dismiss heading, incorrect post-ID XP verifier assumption, and taps
before native navigation settled. The redo verifier now follows the existing template award
key; live dialogs stay within one driver session and navigation has explicit animation waits.
No forced/JS/destructive retry taps or product debug hook were introduced.

## Repeatable durable post recovery

```sh
GETGO_IOS_UDID=<dedicated-booted-simulator-uuid> npm run test:ios:recovery
```

This focused mode reuses the isolated Metro, explicit simulator, real Mailpit OTP and handle
flows above. It additionally needs loopback port **8093** free. The runner validates the actual
upstream as this workspace's local Supabase on 54321, then points only its child Expo process
at an owned proxy on 8093. `.env` and hosted settings are not changed. That temporary backend
URL stays the same across the app restarts so the real backend-scoped recovery namespace works.

The proxy forwards real Auth, Postgres and Storage calls. For the selected post intent it
returns an HTTP 503 either **before forwarding** the RPC or **after a real successful RPC**.
It never fabricates a successful response. This exercises uncertain HTTP outcomes, not
airplane mode, cellular loss, or a native socket interruption. Exact RPC arguments and upload
paths/counts are recorded; auth response bodies and JWTs are not written to the fixture manifest.

Each case chooses the imported synthetic noisy PNG through the actual iOS picker/editor,
types a unique title/caption, selects **PRIVATE** and checks its accessible selected state
before posting. The first error must leave the kept attempt. After terminating/reopening
Expo Go, compose must display the original private title/caption without a picker. Only
**check post** replays the exact request. A second cold compose entry must show an empty form.

SQL and actual downloaded Storage bytes check one post, one photo, one 50-XP award and one
upload per intent, private visibility/text, matching encoded dimensions, JPEG signature,
payload below 500,000 bytes and long edge at most 1600px. The before case must have no post
before recovery; the after case must already be committed. Teardown removes only that test
account's uploads through the real Storage API before deleting its exact account/DB fixtures.
The test account token is kept only in runner memory until that cleanup, then the UI signs out.

Do not use Maestro's generic `hideKeyboard` on compose: its iOS fallback can hit the pinned
Post action. This flow taps the non-action COST label to dismiss the keyboard before selecting
privacy, and never silently repeats the Post tap. The imported synthetic image stays in the
dedicated simulator's photo library; the runner never resets or broadly deletes that library.
A hard kill can also leave that run's scoped local reminder or upload; consult its exact
manifest and clean only those fixtures, never another account or all app data.

## Repeatable upload acknowledgement and abandonment

```sh
GETGO_IOS_UDID=<dedicated-booted-simulator-uuid> npm run test:ios:uploads
```

This separate mode uses the same local-only guard, ports, real OTP, synthetic native picker
input and owned proxy as post recovery. It consumes an actual successful Storage upload,
then returns one HTTP 503 instead of that acknowledgement. At that exact point the runner
records one stored object, zero post RPC attempts and the existing post count. It does not
fabricate success, reset app data, or call a privileged mutation to produce the result.

Each scenario stays within one Maestro session while the in-memory draft must survive:

- **retry:** an actual Storage info read must confirm the immutable key's byte length and
  JPEG content type before the sole post RPC. There must be only one upload: do not resend
  a large photo already confirmed present. Downloaded bytes must match its original SHA-256.
  The original object must not be deleted or overwritten. Unit/browser checks also cover
  a confirmed missing-object code 404 (resend cached bytes to the same key) and unknown
  metadata (fail closed without another upload or post).
- **edit:** the actual name field is edited before retry. The old unused object must be
  removed through the app's exact-key Storage DELETE; the new intent uses another key and
  creates one private post/photo/50-XP award. The original failed intent never reaches RPC.
- **leave:** the real Back control unmounts the failed form. Its unused upload must disappear
  through the app's exact-key DELETE, with no post or XP. Cold compose must be an empty form,
  not a kept attempt; upload-only forms are intentionally not durable drafts.

Final checks require only the two successful photos/posts and 100 XP, with the older confirmed
upload still intact. Actual downloaded bytes must match the upload digest, JPEG signature,
bounded dimensions and size. Account/Storage teardown and sign-out follow the recovery
runbook. The bounded HTTP trace records method, pathname, status, body length and a small
allowlist of content/transport headers, never authorization, query tokens or auth response
bodies. This remains HTTP-failure simulator coverage, not
socket/cellular loss or physical-device certification.

## Verified upload acknowledgement and abandonment — 2026-12-14

`test:ios:uploads` passed end to end on **GetGo Zagreb QA / iOS 26.3 / SDK 57 Expo Go**,
including real cold OTP/handle, all three continuous scenarios, cold empty-compose checks and
sign-out. Source was a synthetic **10,069,417-byte PNG**. Four actual uploads produced bounded
JPEGs; the two posted photos each stored **442,569 bytes, 1206×804**. Downloaded JPEG signature,
length and SHA-256 matched the actual upload. These are QA fixtures, not launch content.

- Retry: one upload, one matching Storage info read, one private post/photo/50-XP award.
- Edit: exact old-key DELETE, a different immutable key, one private post/photo/50-XP award.
- Leave: exact unused-key DELETE, no post RPC, no additional post/XP or kept reminder.
- Final pre-teardown state: two posts/photos/objects, two RPCs, 100 XP. Cleanup used the
  account's real Storage API before exact account/template teardown; independent reads checked
  all 13 completed native/probe manifests empty, including failed runs and a mistyped address.

Evidence: `.context/native-uploads-ios-auth-trace.log`,
`.context/ios-gestures/1797281368955-44782366c5/`,
`.context/native-uploads-{measurements.json,cleanup-verified.json,cleanup-verified.log}`,
and inspected `.context/native-uploads-edited{,-preview}.png`. Also passed **485 unit tests /
66 suites**, clean TypeScript and **16 fresh-export browser post-reliability checks**. No SQL
change or fresh pgTAP run. Own servers stopped and dedicated simulator shut down; local
Supabase remains up. No app/library reset, dependency update or product debug hook.

Failure artifacts remain distinguishable from the passing run: iOS did not expose Select All,
so the edit appends at the title's end; an unsettled keyboard truncated one email, now prevented
by a settle wait, exact field assertion and a proxy signup guard. One initial log read returned
401 before a subsequent cold onboarding passed. Colima was restarted after filesystem I/O
errors; no containers/volumes were deleted. Completed verbose simulator logs were losslessly
archived as `device-simulator.log.gz` to recover disk space; screenshots and command/top-level
logs are unchanged. See the latest `HANDOFF_NEXT.md` entry for the exact failed-run cleanup.

## Auth regression: cold `/you`

A session is not the end of first-time onboarding: Supabase emits it immediately after OTP
verification, before `AuthSheet` checks/claims a handle. `/you` must keep that same sheet
mounted until `onAuthed` fires. The handle lookup is refreshed afterward; stale pre-claim
responses must not overwrite the chosen name. Existing persisted sessions must not start a
new sign-in flow while restoration is pending.

Automated coverage: `__tests__/you-onboarding.test.tsx`, `e2e/onboarding.spec.ts` (real local
OTP + database + reload, at both browser sizes), and `npm run test:ios:log` (native UI plus
actual handle persistence and cold app restart). For a manual native recheck, open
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

## Verified durable post recovery — 2026-12-13

`npm run test:ios:recovery` passed on **GetGo Zagreb QA**, iOS 26.3, Expo Go SDK 57, local
Supabase, including real OTP/handle onboarding and both HTTP fault cases. Each case used the
actual picker/editor and encoder, terminated/reopened Expo Go, restored PRIVATE title/caption,
replayed the exact RPC on **check post**, then cold-opened a clean compose form. Sign-out passed.

| Fault | RPC requests | Uploads | Stored JPEG | Dimensions | Post/photo/XP after replay |
| --- | ---: | ---: | ---: | --- | --- |
| Before forwarding | 2 | 1 | 442,569 bytes | 1206×804 | 1 / 1 / 50 |
| After real successful commit | 2 | 1 | 442,569 bytes | 1206×804 | 1 / 1 / 50 |

The original before case had no post; the after case had already committed before restart.
The recorded after-commit upstream status was 200, withheld behind the proxy's 503. Two
distinct intents left two posts and 100 XP, not an extra award on replay. Actual Storage
downloads matched recorded size/JPEG signature and request dimensions. These are whole
native picker → encoder → upload → restart/recovery observations, not injected photo inputs.

Compose privacy now exposes selected/disabled state and a 44pt target. Unit suite: **479/479 /
66 suites**; TypeScript clean; **4/4** fresh-export browser recovery checks. No SQL changed;
pgTAP was not rerun. Generic `hideKeyboard` and a keyboard-obscured privacy tap were caught
by the harness; it now dismisses via a non-action label, requires PRIVATE selected before
Post, and cold-starts each submission after a missed live-navigation picker tap.

Evidence: `.context/ios-gestures/1797177201617-7f572ec89d/`,
`.context/native-recovery-{ios-complete,jest-final,tsc-final,e2e}.log`,
`.context/native-recovery-measurements.json`, and inspected `.context/native-recovery-restored.png`.
Real Storage API cleanup preceded exact account teardown; all four run manifests were then
independently checked empty for owned accounts/posts/source templates/Storage objects in
`.context/native-recovery-cleanup-verified.log`. The simulator was shut down and owned servers
stopped; local Supabase stays up. Imported synthetic Photos assets were not broadly deleted.
This is not socket-loss, cellular, physical-camera, Android or memory/performance certification.

## Verified auth/log/manager pass — 2026-12-13

Dedicated **GetGo Zagreb QA** simulator, iOS 26.3, Expo Go SDK 57, Maestro, local Supabase.
`npm run test:ios:log` completed all three flows with actual OTP, handle claim, cold session
restoration, 33-bookmark pagination, cancellation/removal, saved-tab manager/quest return,
ordinary tab swipes and sign-out. SQL verified the one removed ID, all 32 retained bookmarks
and saved dates, and unchanged source posts/photos/ordinals/XP. Exact cleanup passed.

This pass reproduced the quest back chip's center being underneath the iOS status bar. After
the safe-inset fix the same ordinary center tap closed the quest and preserved the saved tab.
The original feed/carousel gesture flow passed earlier in the pass; the final post-fix run was
the focused log command, not another combined run. Initial fixture selectors, scroll direction
and sign-out readiness corrections remain in the earlier attempt artifacts.

Unit suite: **478/478 / 66 suites**; TypeScript clean; **6/6** fresh production-export browser
checks for cold exits and both bookmark removal/return variants, mobile and desktop. No schema
changed; pgTAP was not rerun. This was not a new picker/camera or physical-device pass.

Evidence: `.context/ios-gestures/1797176052805-d649c7575c/`,
`.context/native-log-ios-complete.log`, `.context/native-back-chip-{jest-final,tsc-final,e2e}.log`,
and inspected `.context/native-log-saved-return.png` (synthetic fixture pixels/titles).
The runner cleaned its fixtures and stopped its own servers. All six manifests from this pass
were checked empty, including exact cleanup after the early interrupted run. The dedicated
simulator was shut down and local Supabase left running. Native durable post recovery, hardware
and large-list memory/performance remain open; see `PHOTO_POSTING.md` and `TESTFLIGHT.md`.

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
