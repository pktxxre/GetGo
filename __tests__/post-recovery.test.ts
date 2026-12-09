import AsyncStorage from '@react-native-async-storage/async-storage';
import { clearPendingPosts, forgetPendingPost, keepPendingPost, loadPendingPosts, type PendingPost } from '../lib/postRecovery';

const id = '61616161-6161-4161-8161-616161616161';
export const record = (owner = 'u1', postId = id): PendingPost => ({
  version: 1, owner, savedAt: 100,
  request: {
    p_post_id: postId, p_photo_paths: [`${owner}/${postId}/0.jpg`], p_photo_widths: [800], p_photo_heights: [1000],
    p_title: 'a quiet corner', p_caption: 'kept from a lost reply', p_visibility: 'private',
    p_template_id: null, p_effort: 1, p_nerve: null, p_cost_pence: 0,
    p_lon: null, p_lat: null, p_neighbourhood: null,
  },
});

beforeEach(async () => { jest.clearAllMocks(); await AsyncStorage.clear(); });

it('keeps independent reminders per ID and only lists/forgets the requested owner', async () => {
  await keepPendingPost(record());
  await keepPendingPost(record('u1', '71717171-7171-4171-8171-717171717171'));
  await keepPendingPost(record('u2'));
  await AsyncStorage.setItem('getgo.visitor_id', 'not-a-reminder');
  expect(await loadPendingPosts('u1')).toHaveLength(2);
  await forgetPendingPost('u1', id);
  expect(await loadPendingPosts('u1')).toHaveLength(1);
  await clearPendingPosts('u1');
  expect(await loadPendingPosts('u1')).toEqual([]);
  expect(await loadPendingPosts('u2')).toHaveLength(1);
  expect(await AsyncStorage.getItem('getgo.visitor_id')).toBe('not-a-reminder');
});

it('isolates reminders from another backend namespace', async () => {
  await keepPendingPost(record());
  const [key] = await AsyncStorage.getAllKeys();
  await AsyncStorage.setItem(key.replace(/v1:[^:]+:/, 'v1:another-backend:'), JSON.stringify(record()));
  await clearPendingPosts('u1');
  expect(await loadPendingPosts('u1')).toEqual([]);
  expect(await AsyncStorage.getAllKeys()).toHaveLength(1);
});

it('fails closed on a corrupted reminder and can explicitly clear it without parsing', async () => {
  await keepPendingPost(record());
  const [key] = await AsyncStorage.getAllKeys();
  await AsyncStorage.setItem(key, '{broken');
  await expect(loadPendingPosts('u1')).rejects.toThrow();
  await clearPendingPosts('u1');
  expect(await loadPendingPosts('u1')).toEqual([]);
});

it.each([
  { p_photo_paths: ['u2/someone-elses-photo.jpg'] },
  { p_post_id: 'not-an-id' },
  { p_photo_widths: [9000] },
  { p_photo_heights: [] },
  { p_visibility: 'unknown' },
  { p_caption: 'x'.repeat(281) },
  { p_lat: 91 },
])('never replays a malformed persisted request: %o', async (change) => {
  await keepPendingPost(record());
  const [key] = await AsyncStorage.getAllKeys();
  const bad = record();
  Object.assign(bad.request, change);
  await AsyncStorage.setItem(key, JSON.stringify(bad));
  await expect(loadPendingPosts('u1')).rejects.toThrow('invalid');
});

it('does not silently ignore an unavailable local store', async () => {
  const read = jest.spyOn(AsyncStorage, 'getAllKeys').mockRejectedValueOnce(new Error('unavailable'));
  await expect(loadPendingPosts('u1')).rejects.toThrow('unavailable');
  read.mockRestore();
});
