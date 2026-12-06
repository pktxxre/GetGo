# Photo posting reliability

## Contract

Compose owns one `createPostDraft()` for one submission intent. Pass that same draft to
`createPost(input, draft)` on every retry. The draft freezes its first accepted input and
retains its UUID, prepared bytes and acknowledged uploads; concurrent taps share a promise.
Successful retries cannot create another post or award XP again. Migration **031** serializes
overlapping same-ID RPCs before the existing idempotency lookup; all XP remains server-side.

`lib/preparePhoto.ts` decodes actual image dimensions, resizes from the original and produces
JPEG bytes with a long edge **at most 1600px** and a payload **strictly below 500,000 bytes**.
It tries quality 0.82 then 0.6 at successively smaller resolutions. If encoding cannot meet
the limits, posting fails without uploading the original. Small images are not upscaled.
The dimensions stored by `create_post` describe the encoded upload, not the picker preview.

Uploads use `ArrayBuffer` on web and native, as recommended by
[Supabase's React Native upload documentation](https://supabase.com/docs/reference/javascript/storage-from-upload).
Encoding uses the installed contextual
[Expo ImageManipulator API](https://docs.expo.dev/versions/latest/sdk/imagemanipulator/).
The picker preview remains local; bitmap refs and generated web blob URLs are released.
Native encoder cache files remain OS-managed.

## Failure states

| State | Retry | Edit / leave |
| --- | --- | --- |
| Preparation or upload failed; no post RPC sent | Same ID, cached bytes and successful uploads | Editing starts a new intent; discard removes this attempt's unused upload keys, best effort |
| Upload committed but its response was lost | Retry the same immutable key; a 409 requires matching Storage size and JPEG content type | No post RPC was sent, so the abandoned key is safe to remove |
| Any post RPC sent; response failed or could not be confirmed | Same ID and frozen input; server returns the existing post if it committed | Form is read-only. Leaving **never** removes the upload: a committed post may reference it |
| Confirmed success | Cached result, no second RPC | Navigate to the posted quest; retain its photo |

The uncertain-outcome message explains that the post may have gone through and invites a
retry. Draft retention is **in memory while the composer is mounted**, not crash/reload
recovery. Cleanup is deliberately conservative: offline deletes may fail, and files from an
uncertain commit are retained rather than risk breaking a real post. No storage UPDATE policy
or remote orphan-sweeper was added. A server rejection also keeps the submission locked;
the client does not infer non-commit from an arbitrary error response.

The account is checked before work and again before committing. A draft cannot silently
switch authors during image preparation or a retry. Discard waits for pending work and cancels
the commit if no RPC has been sent yet.

## Verification

```sh
npm test -- --runInBand
npx tsc --noEmit
supabase test db
npm run test:posts:db
npm run test:e2e
```

`test:posts:db` uses disposable fixtures in this workspace's local Supabase Docker container.
It observes a real lock wait between two authenticated same-ID calls, then verifies one post,
one photo and one XP award. It neither resets local data nor contacts the hosted project.

The browser suite uses real local Auth, Postgres and Storage. It drops successful upload and
post responses, retries, edits an upload-only failure, and leaves after an uncertain commit.
A deterministic noisy PNG larger than 12MB exercises the actual encoder and upload limits at
mobile and desktop sizes. Reports and measurements live under `.context/`; see
[the browser runbook](e2e/README.md).

The **iOS Simulator library path was verified with real native modules** on 2026-12-06: a
rotated HEIC and large PNG went through the actual picker/editor and upload, with JPEG bytes,
dimensions, corner-pixel orientation and XP checked. Keyboard-open posting also passed after
fixing the action bar's layout. See `NATIVE_QA.md` for measurements and evidence.

Before release, still exercise physical iOS/Android cameras and libraries, airplane-mode retry,
and leaving during preparation/upload. Neither browser nor simulator evidence establishes
physical-camera behavior, Android behavior or real-device memory/performance.
