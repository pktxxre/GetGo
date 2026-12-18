import { supabase } from './supabase';
import { PHOTOS_BUCKET } from './photos';
import type { PreparedPhoto } from './preparePhoto';
import { forgetPendingPost, keepPendingPost, type PendingPost, type PostCommit } from './postRecovery';

/**
 * Post creation (T13-post) — the create side of the loop. A signed-in user photographs a
 * sidequest they went on and posts it; a post IS a completed quest (CLAUDE.md).
 *
 * The DB owns the transaction and all XP math (create_post, D14); the client's only jobs are
 * to put the photo bytes in storage under the user's own prefix (011 RLS) and hand the object
 * keys to the RPC. The idempotency contract is client-driven: we generate the post id up front
 * and reuse it on a retry, so a failed-then-retried post never double-awards.
 *
 * `photoObjectKey`, `extFromUri` and `uuidv4` are pure so Jest can prove the parts that matter;
 * the upload + RPC round-trip is thin glue proven live against the stack.
 */

export type NewPostVisibility = 'public' | 'private';

export type PhotoInput = {
  /** local file uri from the image picker/camera. */
  uri: string;
  /** Source metadata from the picker; uploads are always re-encoded as JPEG. */
  mimeType?: string | null;
  /** Source dimensions, not trusted for upload layout; preparation reads the decoded image. */
  width?: number | null;
  height?: number | null;
};

export type CreatePostInput = {
  photos: PhotoInput[];
  /** the quest's name — becomes the minted template's title on first save (015). Optional. */
  title?: string | null;
  caption?: string | null;
  visibility?: NewPostVisibility;
  /**
   * The template this post completes, when redoing an existing quest ("I did this too"). Set →
   * create_post stamps the next completion_ordinal and rarity climbs; null → a first-of-its-kind
   * post (no template until someone saves it, 015).
   */
  templateId?: string | null;
  /**
   * The author's classification of the quest (016) — effort/nerve as 1..3 tiers, cost in pence
   * (0 = free). Stored on the post and copied onto the template when it's first saved (018), so
   * the stamp block shows real axes instead of "—". Only meaningful on a fresh post; a redo
   * inherits the template's axes, so compose leaves these null in redo mode.
   */
  effort?: number | null;
  nerve?: number | null;
  costPence?: number | null;
  /**
   * Where the quest happened (019/020) — captured from device location at compose time. lon/lat
   * become the post's geog (drives phase-2 nearby); neighbourhood is the fact-line name. Copied
   * onto the template when it's first saved (021). Only sent on a fresh post; a redo inherits the
   * template's location.
   */
  lon?: number | null;
  lat?: number | null;
  neighbourhood?: string | null;
};

/**
 * Parse a pounds string from the compose cost field into integer pence (the DB's unit), or
 * null when the field is empty/unusable. Empty → null (unset, renders "—"); "0" → 0 (free).
 * Rounds to the nearest penny so "4.2" and "4.20" both land on 420. Pure, so Jest proves it.
 */
export function poundsToPence(input: string): number | null {
  const trimmed = input.trim().replace(/^£/, '').trim();
  if (trimmed === '') return null;
  const pounds = Number(trimmed);
  if (!Number.isFinite(pounds) || pounds < 0) return null;
  return Math.round(pounds * 100);
}

/** create_post's jsonb result — the XP state the client animates from (D14). */
export type CreatePostResult = {
  post: { id: string };
  xp_total: number;
  level: number;
  leveled_up: boolean;
};

/** Lowercased extension (no dot). jpg unless the uri clearly says otherwise. */
export function extFromUri(uri: string): string {
  const match = /\.([a-zA-Z0-9]{1,5})(?:\?|#|$)/.exec(uri);
  const ext = match?.[1]?.toLowerCase();
  return ext && ext.length <= 5 ? ext : 'jpg';
}

/** Object key for a post photo: `{userId}/{postId}/{idx}.{ext}` — the first segment is the
 *  owner prefix the storage insert policy checks (011). */
export function photoObjectKey(userId: string, postId: string, idx: number, ext: string): string {
  return `${userId}/${postId}/${idx}.${ext}`;
}

/** RFC-4122 v4 uuid. Uses the platform crypto when present (Expo runtime, web, node ≥19). */
export function uuidv4(): string {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (c?.randomUUID) return c.randomUUID();
  // Fallback: still v4-shaped; only reached where no platform crypto exists.
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (ch) => {
    const r = (Math.random() * 16) | 0;
    return (ch === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

export type PostDraft = {
  readonly id: string;
  readonly started: boolean;
  /** Once a post RPC has been sent, its outcome may be unknown. Retry the frozen submission. */
  readonly locked: boolean;
  submit: (input: CreatePostInput) => Promise<CreatePostResult>;
  discard: () => Promise<void>;
};

async function confirmPost(record: PendingPost): Promise<CreatePostResult> {
  const { data, error } = await supabase.rpc('create_post', record.request);
  if (error) throw error;
  if (data?.post?.id !== record.request.p_post_id) throw new Error('could not confirm the post');
  // A failed local cleanup must not turn a known success into an uncertain outcome. The
  // reminder can safely be checked again: create_post returns the same post without new XP.
  try { await forgetPendingPost(record.owner, record.request.p_post_id); } catch { /* retained reminder */ }
  return data as CreatePostResult;
}

/** Reuses uploaded paths and the original request; never reopens/re-encodes a picker file. */
export async function recoverPost(record: PendingPost): Promise<CreatePostResult> {
  const { data, error } = await supabase.auth.getUser();
  if (error || data?.user?.id !== record.owner) throw new Error('this attempt belongs to another account');
  return confirmPost(record);
}

/**
 * One immutable submission identity, held by compose across retries. Successful uploads are
 * retained; a lost upload acknowledgement is reconciled at the same immutable object key.
 * Never delete or overwrite bytes once a post RPC might have committed.
 */
export function createPostDraft(): PostDraft {
  const id = uuidv4();
  let owner: string | null = null;
  let snapshot: CreatePostInput | null = null;
  let pending: Promise<CreatePostResult> | null = null;
  let disposed = false;
  let commitSent = false;
  let journalPossible = false;
  let result: CreatePostResult | null = null;
  const prepared: PreparedPhoto[] = [];
  const uploaded = new Set<number>();
  const attempted = new Set<string>();
  const active = () => { if (disposed) throw new Error('post draft was discarded'); };

  async function send(input: CreatePostInput): Promise<CreatePostResult> {
    active();
    if (input.photos.length === 0) throw new Error('a post needs at least one photo');
    const { data, error: authError } = await supabase.auth.getUser();
    active();
    const uid = data?.user?.id;
    if (authError || !uid) throw new Error('must be signed in to post');
    if (owner && owner !== uid) throw new Error('this draft belongs to another account');
    owner = uid;
    if (result) return result;
    snapshot ??= { ...input, photos: input.photos.map((photo) => ({ ...photo })) };

    const paths: string[] = [];
    for (let i = 0; i < snapshot.photos.length; i++) {
      if (!prepared[i]) {
        const { preparePhoto } = require('./preparePhoto') as typeof import('./preparePhoto');
        prepared[i] = await preparePhoto(snapshot.photos[i]);
      }
      active();
      const key = photoObjectKey(uid, id, i, 'jpg');
      paths.push(key);
      if (uploaded.has(i)) continue;
      const bucket = supabase.storage.from(PHOTOS_BUCKET);
      if (attempted.has(key)) {
        // A failed acknowledgement may already have stored these immutable bytes. Confirm
        // the existing key before resending a large photo; only a confirmed 404 needs upload.
        const info = await bucket.info(key);
        active();
        if (info.error) {
          if (String((info.error as { statusCode?: string }).statusCode) !== '404') throw info.error;
        } else {
          if (info.data?.size !== prepared[i].bytes.byteLength || info.data?.contentType !== 'image/jpeg') {
            throw new Error('could not confirm the uploaded photo');
          }
          uploaded.add(i);
          continue;
        }
      }
      attempted.add(key); // Include a request whose response may be lost after the upload landed.
      const { error } = await bucket.upload(key, prepared[i].bytes, { contentType: 'image/jpeg', upsert: false });
      active();
      if (error) {
        if (String((error as { statusCode?: string }).statusCode) !== '409') throw error;
        // Unique draft IDs and frozen bytes mean a duplicate can only be this draft's earlier
        // upload. Verify it actually exists before accepting the lost acknowledgement.
        const info = await bucket.info(key);
        active();
        if (info.error || info.data?.size !== prepared[i].bytes.byteLength || info.data?.contentType !== 'image/jpeg') throw error;
      }
      uploaded.add(i);
    }

    // Account changes during image preparation must not submit another person's draft.
    const current = await supabase.auth.getUser();
    active();
    if (current.error || current.data?.user?.id !== owner) throw new Error('account changed before posting');
    const request: PostCommit = {
      p_post_id: id,
      p_photo_paths: paths,
      p_template_id: snapshot.templateId ?? null,
      p_caption: snapshot.caption?.trim() ? snapshot.caption.trim() : null,
      p_visibility: snapshot.visibility ?? 'public',
      p_photo_widths: prepared.map((p) => p.width),
      p_photo_heights: prepared.map((p) => p.height),
      p_title: snapshot.title?.trim() ? snapshot.title.trim() : null,
      p_effort: snapshot.effort ?? null,
      p_nerve: snapshot.nerve ?? null,
      p_cost_pence: snapshot.costPence ?? null,
      p_lon: snapshot.lon ?? null,
      p_lat: snapshot.lat ?? null,
      p_neighbourhood: snapshot.neighbourhood?.trim() ? snapshot.neighbourhood.trim() : null,
    };
    const record: PendingPost = { version: 1, owner: uid, savedAt: Date.now(), request };
    journalPossible = true; // Even a failed storage acknowledgement may have written the key.
    await keepPendingPost(record);
    active();
    const finalUser = await supabase.auth.getUser();
    active();
    if (finalUser.error || finalUser.data?.user?.id !== owner) throw new Error('account changed before posting');
    commitSent = true;
    result = await confirmPost(record);
    return result;
  }

  return {
    id,
    get started() { return snapshot !== null; },
    get locked() { return commitSent; },
    submit(input) {
      // Synchronous guard as well as a disabled button: double taps share one flight.
      if (pending) return pending;
      pending = send(input).finally(() => { pending = null; });
      return pending;
    },
    async discard() {
      disposed = true;
      if (pending) await pending.catch(() => {});
      let safeToDelete = !commitSent;
      if (safeToDelete && journalPossible && owner) {
        // A recovery record must never outlive bytes we remove. If local cleanup fails,
        // retain both rather than let a later explicit recovery publish a broken photo.
        try { await forgetPendingPost(owner, id); } catch { safeToDelete = false; }
      }
      if (safeToDelete && attempted.size) {
        // No post RPC was ever sent, so these attempt-owned keys cannot be referenced by a
        // committed post. Cleanup is best effort; never mask the original action failure.
        try { await supabase.storage.from(PHOTOS_BUCKET).remove([...attempted]); } catch { /* offline */ }
      }
      prepared.length = 0;
    },
  };
}

/** A draft identity is mandatory: never accidentally generate a new post on a retry. */
export function createPost(input: CreatePostInput, draft: PostDraft): Promise<CreatePostResult> {
  return draft.submit(input);
}
