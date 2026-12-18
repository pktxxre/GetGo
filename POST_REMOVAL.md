# Post removal

An author can open their quest and choose **remove this post**, then **remove it for good**.
The inline confirmation can be cancelled with **keep it**. No controls appear for other
authors or signed-out visitors; the database, not the visibility of the button, enforces this.
Cancellation is available only before a removal request is sent. After an uncertain reply,
**keep it** is hidden: the server may already have removed the post, so that action cannot
promise to keep it. Retry checks the same post ID; ordinary navigation can still leave.

## Server contract

Migration **032** adds `delete_post(p_post_id uuid) → uuid`, an authenticated-only,
caller-scoped SECURITY DEFINER function with an empty search path. It rejects missing auth,
tombstoned accounts, missing posts and other authors' posts. Missing and other-owner IDs
have the same denial so a caller cannot probe private ownership.

The function locks the author's row and sets `deleted_at` only if not already set. Retrying
after a lost response confirms the same ID and keeps the first removal timestamp. Existing
post/photo RLS hides the post from every fresh app read, including the author's own reads.
No client UPDATE/DELETE policy or table-write grant is added.

Removal is **soft deletion**, as specified by 003 and the history invariants in CLAUDE.md:

- Post rows/completion counts remain; later completions receive the next ordinal.
- Stamped ordinals, templates, saves, ratings and the append-only XP ledger are not rewritten.
- An old `create_post` retry returns the existing deleted row; it cannot resurrect the post.
- Another completion of the same template cannot farm another post award after removal:
  the existing ledger key remains author + template, not the new post ID.
- Uploaded bytes are **not** deleted. The photos bucket is public (011); already-shared
  photo URLs may continue working. The confirmation and privacy page say this explicitly,
  with a reachable support link for photo removal. This is not authenticated media delivery,
  automatic object erasure or revocation of third-party copies.

`lib/deletePost.ts` verifies the returned ID before clearing any corresponding local creation
reminder. A reminder-cleanup error cannot turn confirmed server removal into a failure.
`DeletePostControl` guards double taps, keeps uncertain outcomes inline with retry, and does
not navigate after unmount/sign-out. Confirmed removal opens `/you`.

## Log freshness

`/you` quietly refreshes on returning focus, skipping the initial load for each account.
Already-visited saves refresh too, so a removed representative source can be replaced by
the next visible completion. Unvisited saves stay lazy.

The shared `usePostList` loader retains ready content when background refresh fails and
rejects superseded request responses. Switching accounts immediately hides old rows, even
before the next effect/fetch; saved-list activation is scoped to the account too. These guards
prevent a slow earlier query from bringing back a removed tile or leaking old private rows.

## Evidence (2026-12-09)

- **336 Jest tests / 51 suites**, TypeScript clean.
- **287 pgTAP tests / 26 files**, including 27 new server/authorization/history assertions.
- **26 production-export browser checks**, mobile + desktop. Four new cases upload a real
  public/private completion, cancel once, remove it, drop the successful response, retry the
  same ID, inspect persisted history/XP, and check owner/anonymous deep links are not found.
- Logs: `.context/delete-post-{jest,tsc,pgtap,e2e}.log`.
- Inspected mobile screenshot: `.context/post-removal-confirm.png`.

Only the existing local Supabase stack was migrated, without a data reset. No hosted writes,
dependencies, version bump, deployment or native release build. This historical pass predates
the separate native mode described below.

## Repeatable native removal

`npm run test:ios:removal` reuses the dedicated simulator, local-only backend guards, owned
proxy and real cold OTP/handle flow in `NATIVE_QA.md`. It creates two actual photo completions
of one fixture template through the native picker/editor and redo form: **public + reply lost
after removal commit**, then **private + request withheld before commit**. These two paired
scenarios are not a full four-way visibility/fault matrix or real socket/airplane-mode coverage.

Each case visits the real log, opens its completion, cancels once without sending an RPC,
checks the public-photo-link disclosure, then sends and explicitly retries the same removal
ID. Only `deleted_at` may change. An after-commit retry must retain its first timestamp.
Exact history snapshots include the source completion, both owned completions, an owned
bookmark/date and a legitimate public-post rating. Source ordinal 1 and later ordinals 2/3,
all three completions, templates, photos, ratings, saves and XP must survive soft deletion.
The two same-template completions must share the original single **50-XP** post award; the
second completion after removal earns no additional award.

The app must issue no Storage DELETE. Actual unauthenticated photo downloads after removal
must still match the original upload SHA-256 and JPEG metadata. The refreshed log must be
empty, and cold owner/anonymous links must be not found. Other-author and signed-out screens
must expose no removal controls. Test-owned media is deliberately removed via the real owned
Storage API only during harness teardown, before exact fixture-account cleanup; that is not
product photo erasure. No app/library reset or hosted write.

Verified **2026-12-16** on the dedicated iOS 26.3 simulator: both paired native cases passed,
including cancel/retry, stable timestamps, empty-log return, owner/anonymous cold links,
retained actual JPEG bytes and unchanged history. The two ordinals 2/3 survived with just the
single original 50-XP award. A misleading post-request **keep it** action was removed, backed
by an initially failing unit regression and actual browser/native lost-commit checks.

**486 unit tests / 66 suites**, clean TypeScript and **4 fresh-export browser cases** passed.
All six native run fixtures were independently audited empty after exact owned-media/account
cleanup. No schema, dependency, XP-policy or hosted change; pgTAP was not rerun. See
`NATIVE_QA.md` and `.context/native-removal-*` for reproducible commands and evidence.
