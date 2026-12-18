import AsyncStorage from '@react-native-async-storage/async-storage';

/** The exact, normalized create_post request. No picker URI, encoded photo or auth token. */
export type PostCommit = {
  p_post_id: string;
  p_photo_paths: string[];
  p_photo_widths: number[];
  p_photo_heights: number[];
  p_template_id: string | null;
  p_title: string | null;
  p_caption: string | null;
  p_visibility: 'public' | 'private';
  p_effort: number | null;
  p_nerve: number | null;
  p_cost_pence: number | null;
  p_lon: number | null;
  p_lat: number | null;
  p_neighbourhood: string | null;
};

export type PendingPost = { version: 1; owner: string; savedAt: number; request: PostCommit };

// Different backends/accounts must never see or overwrite each other's reminders. Separate
// keys also avoid a read-modify-write race between two composers/browser tabs.
const namespace = `getgo.pending-post.v1:${encodeURIComponent(process.env.EXPO_PUBLIC_SUPABASE_URL ?? 'http://localhost:54321')}:`;
const ownerPrefix = (owner: string) => `${namespace}${encodeURIComponent(owner)}:`;
const keyFor = (owner: string, id: string) => `${ownerPrefix(owner)}${id}`;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const textOrNull = (v: unknown, max: number) => v === null || (typeof v === 'string' && v.length <= max);
const int = (v: unknown, min: number, max: number) => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
const coord = (v: unknown, max: number) => v === null || (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= max);

function valid(record: PendingPost, owner: string): boolean {
  const r = record?.request;
  return record?.version === 1 && record.owner === owner && Number.isFinite(record.savedAt) && !!r &&
    typeof r.p_post_id === 'string' && uuid.test(r.p_post_id) &&
    Array.isArray(r.p_photo_paths) && r.p_photo_paths.length > 0 &&
    r.p_photo_paths.every((path, i) => path === `${owner}/${r.p_post_id}/${i}.jpg`) &&
    Array.isArray(r.p_photo_widths) && Array.isArray(r.p_photo_heights) &&
    r.p_photo_widths.length === r.p_photo_paths.length && r.p_photo_heights.length === r.p_photo_paths.length &&
    r.p_photo_widths.every((n) => int(n, 1, 1600)) && r.p_photo_heights.every((n) => int(n, 1, 1600)) &&
    (r.p_template_id === null || (typeof r.p_template_id === 'string' && uuid.test(r.p_template_id))) &&
    textOrNull(r.p_title, 80) && textOrNull(r.p_caption, 280) && textOrNull(r.p_neighbourhood, 200) &&
    (r.p_visibility === 'public' || r.p_visibility === 'private') &&
    (r.p_effort === null || int(r.p_effort, 1, 3)) && (r.p_nerve === null || int(r.p_nerve, 1, 3)) &&
    (r.p_cost_pence === null || int(r.p_cost_pence, 0, 2147483647)) && coord(r.p_lon, 180) && coord(r.p_lat, 90);
}

/** A failed write is a posting failure: never send a request we cannot recover after a reload. */
export async function keepPendingPost(record: PendingPost): Promise<void> {
  const serialized = JSON.stringify(record);
  if (serialized.length > 16_384 || !valid(record, record.owner)) throw new Error('invalid post recovery record');
  await AsyncStorage.setItem(keyFor(record.owner, record.request.p_post_id), serialized);
}

export async function loadPendingPosts(owner: string): Promise<PendingPost[]> {
  const keys = (await AsyncStorage.getAllKeys()).filter((key) => key.startsWith(ownerPrefix(owner)));
  const entries = await AsyncStorage.multiGet(keys);
  return entries.flatMap(([key, raw]) => {
    // Another tab may have just confirmed/forgotten it while we were listing keys.
    if (raw === null) return [];
    if (raw.length > 16_384) throw new Error('invalid post recovery record');
    const record: PendingPost = JSON.parse(raw);
    if (!valid(record, owner) || key !== keyFor(owner, record.request.p_post_id)) throw new Error('invalid post recovery record');
    return [record];
  }).sort((a, b) => a.savedAt - b.savedAt || a.request.p_post_id.localeCompare(b.request.p_post_id));
}

/** Only the local reminder: never remove an upload that a committed post might reference. */
export async function forgetPendingPost(owner: string, id: string): Promise<void> {
  await AsyncStorage.removeItem(keyFor(owner, id));
}

/** Also works for damaged records, without parsing or touching other accounts' storage. */
export async function clearPendingPosts(owner: string): Promise<void> {
  const keys = (await AsyncStorage.getAllKeys()).filter((key) => key.startsWith(ownerPrefix(owner)));
  if (keys.length) await AsyncStorage.multiRemove(keys);
}
