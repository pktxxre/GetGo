const chain: any = {};
const mockRpc = jest.fn((..._args: unknown[]) => chain);
let mockResponse: any;
jest.mock('../lib/supabase', () => ({ supabase: { rpc: (...args: unknown[]) => mockRpc(...args) } }));
import { fetchNearbyPage } from '../lib/feed';
const origin = { lon: -0.1, lat: 51.5 };
const point = '0101000020E61000009A9999999999B9BF0000000000C04940';
const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const row = (n: number) => ({ id: id(n), geog: point, caption: `nearby ${n}`, completion_ordinal: null,
  created_at: '2026-12-12T12:00:00Z', neighbourhood: 'London', author: { handle: 'qa' }, template: null,
  photos: [{ storage_path: 'https://e2e.getgo.test/photo.png', idx: 0, width: 2, height: 1 }] });
beforeEach(() => {
  mockRpc.mockClear(); chain.select = jest.fn(() => chain);
  mockResponse = { data: [], error: null };
  chain.then = (resolve: (result: unknown) => void) => resolve(mockResponse);
});
it('looks ahead once and carries the exact displayed point/ID and origin, not a rounded distance', async () => {
  mockResponse.data = [row(1), row(2), row(3)];
  const page = await fetchNearbyPage(origin, { limit: 2 });
  expect(mockRpc).toHaveBeenCalledWith('feed_nearby_page', { p_lon: -0.1, p_lat: 51.5, p_limit: 3, p_after_point: null, p_after_id: null });
  expect(chain.select.mock.calls[0][0]).toContain('geog::text');
  expect(page.items.map((item) => item.id)).toEqual([id(1), id(2)]);
  expect(page.items[1].photo?.aspectRatio).toBe(2);
  expect(page.next).toEqual({ point, id: id(2), ...origin });
  await fetchNearbyPage(origin, { after: page.next!, limit: 2 });
  expect(mockRpc).toHaveBeenLastCalledWith('feed_nearby_page', { p_lon: -0.1, p_lat: 51.5, p_limit: 3, p_after_point: point, p_after_id: id(2) });
});
it('ends on an exactly-full final page, bounds requests, and treats no rows as empty', async () => {
  mockResponse.data = [row(1), row(2)];
  expect((await fetchNearbyPage(origin, { limit: 2 })).next).toBeNull();
  await fetchNearbyPage(origin, { limit: 10000 });
  expect(mockRpc.mock.calls.at(-1)).toEqual(['feed_nearby_page', expect.objectContaining({ p_limit: 101 })]);
  mockResponse.data = null;
  expect(await fetchNearbyPage(origin, { limit: NaN })).toEqual({ items: [], next: null });
  expect(mockRpc.mock.calls.at(-1)).toEqual(['feed_nearby_page', expect.objectContaining({ p_limit: 41 })]);
});
it.each([{ lon: Infinity, lat: 0 }, { lon: 0, lat: NaN }, { lon: 181, lat: 0 }, { lon: 0, lat: -91 }])('rejects invalid origin %j before querying', async (coords) => {
  await expect(fetchNearbyPage(coords)).rejects.toThrow('Invalid nearby origin');
  expect(mockRpc).not.toHaveBeenCalled();
});
it.each([
  { point: 'POINT(0 0)', id: id(1), ...origin },
  { point, id: 'bad-id', ...origin },
  { point, id: id(1), lon: -0.2, lat: origin.lat },
])('rejects malformed or moved-origin cursors before querying', async (after) => {
  await expect(fetchNearbyPage(origin, { after })).rejects.toThrow('Invalid nearby cursor');
  expect(mockRpc).not.toHaveBeenCalled();
});
it('keeps transport failures as errors rather than an empty last page', async () => {
  mockResponse = { data: null, error: new Error('offline') };
  await expect(fetchNearbyPage(origin)).rejects.toThrow('offline');
});
