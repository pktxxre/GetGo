# Curated London catalog

`quests.json` is the launch catalog (eng plan D15). It starts empty deliberately: preview
fixtures in `sample-quests.ts` and `supabase/seed.sql` are not real launch content.

A feed post is a quest someone actually completed. Catalog entries supply canonical quest
metadata; an optional **existing public post** supplies the real author, photo and completion.
The importer never invents accounts, photos, completions, ratings, timestamps or XP.

## Entry format

```json
{
  "version": 1,
  "quests": [
    {
      "slug": "your-stable-quest-slug",
      "title": "your verified quest title",
      "neighbourhood": "Peckham",
      "latitude": 51.47,
      "longitude": -0.07,
      "effort": 1,
      "nerve": 2,
      "costPence": 0,
      "originPostId": null
    }
  ]
}
```

This is a **format example**, not a verified recommendation or publishable quest. Replace it
with the actual title, neighbourhood and coordinates of a London quest. Use real photos and
posts supplied by their author, with permission to publish them; do not copy social-media
photos or manufacture completion history to fill an empty feed.

| Field | Contract |
|---|---|
| `slug` | Stable lowercase kebab-case key, 1–80 characters; unique in the file. Do not rename an imported slug casually. |
| `title` | Canonical quest name, 1–80 characters; trimmed. Match the app's lowercase voice. |
| `neighbourhood` | Verified short location label, 1–60 characters; trimmed. |
| `latitude`, `longitude` | Required finite numbers, world-coordinate ranges; latitude first in JSON, longitude first in PostGIS. Verify the actual London location yourself. |
| `effort`, `nerve` | Optional `1` / `2` / `3`, or `null` for unclassified. |
| `costPence` | Optional nonnegative integer pence; `0` is free, `null` is unknown. No guessed prices. |
| `originPostId` | Optional real post UUID copied from `/quest/<id>`; unique in the file. Missing/null means template-only. |

Unknown fields and duplicate slugs/source posts are rejected. There are no fields for authors,
photos, counts, ordinals or XP: those facts already belong to the existing post and database.

## Preview, plan, apply

```sh
npm run catalog:check
mkdir -p .context
npm run --silent catalog:plan > .context/catalog-plan.sql
```

Both commands work offline, without credentials or a database. `check` validates the whole
file and previews its entries; it does **not** query the DB to establish source-post eligibility.
`plan` emits only SQL for review. You can use another file with `-- --file path/to/quests.json`.

To apply to this workspace's running **local** Supabase:

```sh
npm run catalog:import
```

This reads `project_id` from `supabase/config.toml` and uses Docker's local database container.
It never follows the hosted URL in `.env`, needs no production service key, and never resets
data. An empty catalog is an explicit no-op. The default CLI invocation without a mode is
also preview-only.

For a hosted import, review the generated SQL and have an authorized operator run that exact
transaction through an administrative Postgres connection. The CLI intentionally has no
automatic hosted-write path. Content changes are **not migrations** and are not included in
schema replay.

## Idempotence and source-post rules

- Templates upsert by slug and retain their UUID. Existing `origin='user'` templates are never
  overwritten, reclassified or silently merged into a new curated template.
- Imported metadata is a full snapshot: omitted optional axes/cost become `null`. Removing an
  entry from the JSON does not delete its database row. Omitting `originPostId` does not unlink
  any existing completion.
- A source must exist, be public and not soft-deleted, have a live author and at least one photo
  record. This check is not a claim that the photo's licensing or real-world activity was verified.
- An untemplated source can be linked only to a template with no completions. It gets the same
  one-time ordinal-1 backfill used by first-save minting. A replay of that link is a no-op.
- Already-linked sources must be the same template's ordinal-1 origin. The importer refuses to
  re-home a post, replace a different origin, or change a stamped ordinal.
- Author, caption, post title, photos, creation time, original post location and XP stay intact.
  Template metadata supplies the canonical name/location/axes on existing feed/detail screens.
  Nearby sorting still uses each post's own location; the importer does not invent one.
- The whole file is one transaction: an invalid source or conflicting slug rolls back every
  entry. Shared source-post advisory locks serialize imports with first-save template minting.

**Visibility:** template-only entries do not create feed cards or saved-log cards. To appear in
the existing post-based feed, a quest needs a real visible completion post. A new source link
can be saved and redone through the existing app; no separate editorial feed is introduced.

## Verification

```sh
npx jest __tests__/catalog.test.ts --runInBand
npm run test:catalog:db
```

The first checks validation, preview/no-write defaults, SQL output and CLI failures. The
second uses this workspace's local Postgres only: rollback tests cover real origin linkage,
metadata replay, Unicode/quote round-trips, no invented rows, source eligibility, atomic failure
and immutable history. Two concurrent tests commit uniquely identified disposable fixtures,
observe the shared lock and clean them up in `finally`, proving both import-first and
first-save-first ordering. They do not touch existing seed/user data or hosted services.

These are administrative import checks, not RLS tests. Existing RLS security assertions remain
in pgTAP (`supabase test db`). No schema or RLS policy is changed by the importer.
