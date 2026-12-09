# Post removal

An author can open their quest and choose **remove this post**, then **remove it for good**.
The inline confirmation can be cancelled with **keep it**. No controls appear for other
authors or signed-out visitors; the database, not the visibility of the button, enforces this.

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
dependencies, version bump, deployment or native release build. Native interaction QA for
this new control remains outstanding; earlier native QA predates it.
