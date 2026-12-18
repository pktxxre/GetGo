# Browsing farther nearby

Nearby now continues beyond its first 40 visible completed quests. **Load more** uses the
same opted-in location throughout a browse. Moving the device does not silently rerank an
already-loaded list. **Update location** explicitly captures a new position and starts again
at page one; denial or failure stays inline and leaves the other tabs reachable.

## Distance and visibility contract

Migration `033_nearby_pages.sql` adds `feed_nearby_page`. It is **SECURITY INVOKER**, has an
empty search path, and grants execution only to anonymous/authenticated app roles, not PUBLIC.
Existing post RLS removes other people's private posts, soft-deleted posts and blocked authors
**before** the ordered limit/lookahead. Own private completions remain available. Unlocated
posts, including non-null empty PostGIS points, do not appear. No new table, write privilege, XP rule or privileged visibility bypass.
The older `feed_nearby` RPC remains compatible for existing callers.

Order is the existing geography KNN distance (`<->`, spherical metres), then post UUID ascending.
It is not a switch to spheroidal `ST_Distance` ordering. Forty rows plus one lookahead determine
whether continuation is available. The raw endpoint caps its request at 101 rows. No offset,
client-side distance ranking, radius cutoff or invented distance label is used.

The cursor holds the final **displayed** post's exact geography text and ID, plus the original
query coordinates. The API selects `geog::text` (EWKB), not rounded coordinates or distances.
Postgres computes the boundary from that point using the same distance operator and origin.
Consequently even extremely close distances remain distinct; equal distances continue by ID.
Hiding or deleting the cursor's post does not strand browsing: there is no anchor-row lookup
and no need to read inaccessible content. The cursor is request data, not a capability to read
that post. Malformed/partial cursors and invalid origins fail rather than restarting page one.
The client refuses a cursor paired with different origin coordinates.

Cursors/coordinates remain in memory; no new storage, analytics, location watcher, background
tracking or cross-device state. Post geography is already part of the readable post record;
this does not introduce authenticated photo delivery or change the public bucket contract.

## Client lifecycle

`useNearby` stays lazy until selected and waits for auth restoration. Continuations, retries,
focus refreshes and viewer changes reuse an established opted-in origin without another GPS
request. A first capture interrupted by identity change, or a denied capture, needs an explicit
retry before asking again. Concurrent initial/focus reads share a pending capture. A superseded
GPS result cannot overwrite a newer explicit location update, and old-viewer retry callbacks
cannot clear the new viewer's origin. On web, capture explicitly overrides Expo's default
`maximumAge: Infinity` with zero; otherwise a location update could keep an indefinitely cached
browser fix. Native capture options are unchanged.

The inline **try again** action distinguishes a denied capture from a transport error. After
denial it may request location again; after a failed first feed read it retries with the already
chosen coordinates. Moving while offline must not silently reanchor that retry. The ready
**update location** action still deliberately captures a new position and resets pagination.

The shared `usePostList` now treats the cursor as a generic opaque type. Existing time-feed
and saved tuples are unchanged. Nearby inherits retained-grid retry, deduplication, stale reply
rejection, immediate viewer isolation and atomic refresh of the complete loaded page window.
Returning from a quest refreshes Nearby only after this viewer has visited it; activation does
not carry across accounts while on another tab. Background focus never
activates location on its own. All loaded items publish to the existing quest carousel.
Only the selected tab exposes its continuation. Update location is a 44pt text action with no
new animation; an explicit update supersedes older page/refresh work and clears its cursor.

## Verification

- API/hook checks cover exact point/ID/origin continuation, bounds, final pages, errors,
  location reuse, denial/interruption, stale viewer callbacks, overlapping GPS and new-location
  reset. Front-door checks cover lazy focus refresh and the explicit location action.
- Real-role pgTAP checks the invoker/ACL/search-path contract, tie order, RLS before limits,
  own-private visibility, continuation after anchor deletion, sub-millimetre separation,
  malformed/partial inputs and server bounds.
- `e2e/nearby-pages.spec.ts` uses only synthetic local test-owned rows: 83 visible quests,
  private/deleted/blocked/unlocated/empty-point distractors, tied distances across the page boundary and
  a farther own-private completion. It exhausts a transport outage, removes both an earlier
  row and the cursor row, inserts before the boundary, retries the same cursor, opens an older
  quest and revalidates the loaded window. Browser GPS calls are counted: device movement alone
  causes no recapture, while explicit update uses the new origin and resets to 40 rows.
- Existing cross-tab sign-out browser checks now exercise this RPC and require every cached
  private photo/caption to disappear before the anonymous reads finish.

Tests run against the local stack only. Teardown removes exact test IDs, not user data. The
browser harness waits for the horizontal panel to land before scrolling/clicking its distant
footer; no forced/JavaScript click is used. Do not run browser fixture population alongside
pgTAP: the older 022 test assumes an otherwise-small nearby catalog before its limit.

`npm run test:ios:nearby` exercises native permission dialogs, denial/opt-in, a first-read HTTP
outage, movement before same-origin retry, quest return, explicit reanchoring and lazy cold home.
See `NATIVE_QA.md`. Large-grid performance, physical hardware and production deployment remain
separate gates.

Verified 2026-12-12: **447 unit tests / 63 suites**, **329 pgTAP checks / 28 files**, clean
TypeScript, **60 full-suite production-export browser checks**. After final empty-geography
and per-viewer activation hardening, all **10 Nearby/privacy checks** passed again against a
fresh export. Logs: `.context/nearby-pages-jest-isolated.log`,
`.context/nearby-pages-pgtap-final.log`, `.context/nearby-pages-tsc-final.log`,
`.context/nearby-pages-e2e-{final,last-change}.log`. Inspected
`.context/nearby-pages-retry.png`. Migration 033 is applied locally only; no hosted deployment.


Verified 2026-12-17: fixed the front-door first-read transport retry to reuse its opted-in
origin. The new UI regression failed before the fix. **488 unit tests / 66 suites**, clean
TypeScript and **4 fresh production-export Nearby browser checks** passed. Browser GPS stayed
at one capture after movement+transport retry; only explicit update made it two. Native real
permission denial/opt-in, initial HTTP outage, moved-device same-origin retry, quest return,
explicit reanchor and cold signed-out home all passed. Exact source history stayed unchanged;
both native attempts' fixture accounts/rows/objects audited absent. Evidence:
`.context/native-nearby-{regression-red,e2e,ios-isolated}.log`,
`.context/native-nearby-jest-isolated.log`, `.context/native-nearby-invariants.json` and
`.context/native-nearby-cleanup-verified.json`. No fresh pgTAP (no SQL change), hosted deployment
or physical-device certification.
