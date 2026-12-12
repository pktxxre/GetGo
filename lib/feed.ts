import { supabase } from './supabase';
import { aspectRatio, photoUri } from './photos';

/**
 * The feed data layer (T12). One query over `posts` — a post IS a completed quest
 * (CLAUDE.md), so the feed is not a join across a separate quest entity. RLS does the
 * privacy work: anon and authenticated both hit `posts_visible`, which already hides
 * private and soft-deleted rows, so the client never filters for safety — only for intent.
 *
 * The wire→view mapping is a pure function (`toFeedItem`) so it can be unit-tested without a
 * network or a running database — the one part of this file Jest can meaningfully cover
 * (RLS itself is pgTAP's job; a Node test with any key proves nothing about policies).
 */

/** A single primary photo, resolved to something the <Image> can render. */
export type FeedPhoto = {
  uri: string;
  /** width / height — reserves tile geometry so the masonry never reflows (DESIGN → Motion). */
  aspectRatio: number;
};

/** One tile in the masonry: photo → caption → `ORDINAL · NEIGHBOURHOOD` fact line. */
export type FeedItem = {
  id: string;
  caption: string | null;
  /** completion_ordinal — "you're the 4th ever". NULL for a template-less post. */
  ordinal: number | null;
  neighbourhood: string | null;
  handle: string | null;
  photo: FeedPhoto | null;
};

/** Keep the wire timestamp intact: Date.toISOString() would lose Postgres microseconds. */
export type PostCursor = { createdAt: string; id: string };
export type PostPage = { items: FeedItem[]; next: PostCursor | null };

function cursorFilter(after: PostCursor, kind: 'post' | 'save' = 'post'): string {
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(after.id)
    || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(after.createdAt)
    || !Number.isFinite(Date.parse(after.createdAt))) throw new Error(`Invalid ${kind} cursor.`);
  return `created_at.lt."${after.createdAt}",and(created_at.eq."${after.createdAt}",id.lt.${after.id})`;
}

type PageOptions = { after?: PostCursor; limit?: number };

/** Stable newest-first pages for discovery and completed-quest profiles. RLS filters BEFORE
 * the lookahead/limit; cursors refer to the final displayed row, never the lookahead row. */
async function fetchPostPage(userId: string | undefined, { after, limit = 40 }: PageOptions): Promise<PostPage> {
  const size = Number.isInteger(limit) && limit > 0 ? Math.min(limit, 100) : 40;
  const filter = after ? cursorFilter(after) : null;
  let query = supabase.from('posts').select(FEED_SELECT).is('deleted_at', null)
    .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(size + 1);
  if (userId !== undefined) query = query.eq('user_id', userId);
  if (filter) query = query.or(filter);
  const { data, error } = await query;
  if (error) throw error;
  const rows = (data ?? []) as unknown as FeedRow[];
  const page = rows.slice(0, size);
  const last = page[page.length - 1];
  return {
    items: page.map(toFeedItem),
    next: rows.length > size ? { createdAt: last.created_at, id: last.id } : null,
  };
}

export function fetchFeedPage(options: PageOptions = {}): Promise<PostPage> {
  return fetchPostPage(undefined, options);
}

export function fetchUserPostsPage(userId: string, options: PageOptions = {}): Promise<PostPage> {
  return fetchPostPage(userId, options);
}

/** Shape returned by the PostgREST nested select below. to-one → object, to-many → array. */
type FeedRow = {
  id: string;
  caption: string | null;
  completion_ordinal: number | null;
  created_at: string;
  /** the post's own captured neighbourhood — the fallback before a template is minted (019). */
  neighbourhood: string | null;
  author: { handle: string | null } | null;
  template: { neighbourhood: string | null } | null;
  photos: { storage_path: string; idx: number; width: number | null; height: number | null }[];
};

// The columns the feed needs, and only those. Embeds resolve through the FKs PostgREST
// already knows about (posts.user_id → users, posts.template_id → quest_templates,
// post_photos.post_id → posts).
const FEED_SELECT =
  'id,caption,completion_ordinal,created_at,neighbourhood,' +
  'author:users(handle),' +
  'template:quest_templates(neighbourhood),' +
  'photos:post_photos(storage_path,idx,width,height)';

/** Pure wire→view mapping. Picks the primary photo (lowest idx) and resolves its URL. */
export function toFeedItem(row: FeedRow): FeedItem {
  const primary = [...row.photos].sort((a, b) => a.idx - b.idx)[0];
  return {
    id: row.id,
    caption: row.caption,
    ordinal: row.completion_ordinal,
    // Template name is canonical; fall back to the post's own for a not-yet-minted post (019).
    neighbourhood: row.template?.neighbourhood ?? row.neighbourhood ?? null,
    handle: row.author?.handle ?? null,
    photo: primary
      ? { uri: photoUri(primary.storage_path), aspectRatio: aspectRatio(primary.width, primary.height) }
      : null,
  };
}

/**
 * Fetch the newest public posts for the front door. `deleted_at is null` is stated for
 * intent and to hit the partial `posts_feed` index; RLS enforces it regardless. Newest
 * first — the "what's new" tab. Other tabs (popular / rarest / nearby) are separate queries,
 * not wired yet (rarest is still "confirm before building" in DESIGN.md → Open).
 */
export async function fetchFeed({ limit = 40 }: { limit?: number } = {}): Promise<FeedItem[]> {
  const { data, error } = await supabase
    .from('posts')
    .select(FEED_SELECT)
    .is('deleted_at', null)
    .order('created_at', { ascending: false })
    .limit(limit);

  if (error) throw error;
  return (data as unknown as FeedRow[]).map(toFeedItem);
}

/**
 * The "nearby" feed — the same masonry, ordered by distance from the viewer instead of by time.
 * The `feed_nearby` RPC (022) does the KNN sort in Postgres and returns `setof posts`, so we
 * embed author/template/photos on the result exactly as the time feed does; the RPC's order is
 * preserved. RLS runs inside the (invoker) function, so private posts stay hidden here too.
 */
export async function fetchNearby(
  coords: { lon: number; lat: number },
  { limit = 40 }: { limit?: number } = {},
): Promise<FeedItem[]> {
  const { data, error } = await supabase
    .rpc('feed_nearby', { p_lon: coords.lon, p_lat: coords.lat, p_limit: limit })
    .select(FEED_SELECT);

  if (error) throw error;
  return (data as unknown as FeedRow[]).map(toFeedItem);
}

/** Opaque source-point anchor, bound to the exact opted-in browsing origin. Keeping the
 * original EWKB avoids rounding distances or looking up a now-hidden/deleted anchor post. */
export type NearbyCursor = { point: string; id: string; lon: number; lat: number };
export type NearbyPage = { items: FeedItem[]; next: NearbyCursor | null };
export async function fetchNearbyPage(
  coords: { lon: number; lat: number },
  { after, limit = 40 }: { after?: NearbyCursor; limit?: number } = {},
): Promise<NearbyPage> {
  if (!Number.isFinite(coords.lon) || !Number.isFinite(coords.lat)
    || Math.abs(coords.lon) > 180 || Math.abs(coords.lat) > 90) throw new Error('Invalid nearby origin.');
  if (after && (after.lon !== coords.lon || after.lat !== coords.lat
    || !/^[0-9a-f]{50}$/i.test(after.point)
    || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(after.id))) throw new Error('Invalid nearby cursor.');
  const size = Number.isInteger(limit) && limit > 0 ? Math.min(limit, 100) : 40;
  const { data, error } = await supabase.rpc('feed_nearby_page', {
    p_lon: coords.lon, p_lat: coords.lat, p_limit: size + 1,
    p_after_point: after?.point ?? null, p_after_id: after?.id ?? null,
  }).select(`${FEED_SELECT},geog::text`);
  if (error) throw error;
  const rows = (data ?? []) as unknown as (FeedRow & { geog: string })[];
  const page = rows.slice(0, size);
  const last = page[page.length - 1];
  return {
    items: page.map(toFeedItem),
    next: rows.length > size ? { point: last.geog, id: last.id, lon: coords.lon, lat: coords.lat } : null,
  };
}

/**
 * One user's completed quests, newest first — the same posts query, filtered to an author.
 * RLS does exactly the right thing without a special case: on your own profile you see your
 * public *and* private posts (the `posts_visible` policy lets you see your own), on someone
 * else's you see only their public ones. So there's no separate "is this me?" branch — the
 * policy is the branch.
 */
export async function fetchUserPosts(
  userId: string,
  { limit = 40 }: { limit?: number } = {},
): Promise<FeedItem[]> {
  const { data, error } = await supabase
    .from('posts')
    .select(FEED_SELECT)
    .eq('user_id', userId)
    .is('deleted_at', null)
    .order('created_at', { ascending: false })
    .limit(limit);

  if (error) throw error;
  return (data as unknown as FeedRow[]).map(toFeedItem);
}

type SavedSource = Pick<FeedRow, 'id' | 'caption' | 'neighbourhood' | 'photos'> & {
  template: { title: string | null; neighbourhood: string | null } | null;
};
/**
 * Pure wire→view mapping for a saved tile. Unlike a feed tile, a saved quest is shown by its
 * QUEST NAME (the template title), not one person's caption, and it carries NO rarity ordinal:
 * a saved log is a list of quests-to-do, so a column of red "1ST"s would both read flat and
 * dilute the rarity mark (DESIGN: red is the one fact, not decoration). The tile therefore
 * renders as title + neighbourhood only — QuestTile draws no red when `ordinal` is null.
 */
export function toSavedItem(row: SavedSource): FeedItem {
  const primary = [...row.photos].sort((a, b) => a.idx - b.idx)[0];
  return {
    id: row.id,
    caption: row.template?.title ?? row.caption ?? null,
    ordinal: null,
    neighbourhood: row.template?.neighbourhood ?? row.neighbourhood ?? null,
    handle: null,
    photo: primary
      ? { uri: photoUri(primary.storage_path), aspectRatio: aspectRatio(primary.width, primary.height) }
      : null,
  };
}

/** Same tuple shape, but this ID/timestamp belong to the SAVE, never its displayed post. */
export type SavedCursor = PostCursor;
type SavedPageRow = {
  id: string; created_at: string;
  template: { title: string; neighbourhood: string | null; posts: Omit<SavedSource, 'template'>[] };
};
const SAVED_PAGE_SELECT = 'id,created_at,template:quest_templates!inner(title,neighbourhood,' +
  'posts:posts!inner(id,caption,neighbourhood,photos:post_photos(storage_path,idx,width,height)))';

/** Own bookmarks, newest-save first. Both !inner joins propagate visible-source existence
 * BEFORE root lookahead/limit. Embedded limit is per template, so a popular template cannot
 * consume the response budget or hide another saved quest's origin. No privileged RPC. */
export async function fetchSavedQuestsPage(
  userId: string,
  { after, limit = 40 }: { after?: SavedCursor; limit?: number } = {},
): Promise<PostPage> {
  const size = Number.isInteger(limit) && limit > 0 ? Math.min(limit, 100) : 40;
  const filter = after ? cursorFilter(after, 'save') : null;
  let query = supabase.from('saves').select(SAVED_PAGE_SELECT).eq('user_id', userId)
    .is('template.posts.deleted_at', null)
    .order('created_at', { ascending: false }).order('id', { ascending: false })
    .order('completion_ordinal', { ascending: true, nullsFirst: false, referencedTable: 'template.posts' })
    .order('id', { ascending: true, referencedTable: 'template.posts' })
    .limit(size + 1).limit(1, { referencedTable: 'template.posts' });
  if (filter) query = query.or(filter);
  const { data, error } = await query;
  if (error) throw error;
  const rows = (data ?? []) as unknown as SavedPageRow[];
  const page = rows.slice(0, size);
  const last = page[page.length - 1];
  return {
    items: page.map((row) => {
      const source = row.template.posts[0];
      if (!source) throw new Error('Missing saved quest source.');
      return toSavedItem({ ...source, template: row.template });
    }),
    next: rows.length > size ? { createdAt: last.created_at, id: last.id } : null,
  };
}

/** One-batch compatibility wrapper; the app uses the page API and its continuation. */
export async function fetchSavedQuests(
  userId: string,
  { limit = 40 }: { limit?: number } = {},
): Promise<FeedItem[]> {
  return (await fetchSavedQuestsPage(userId, { limit })).items;
}
