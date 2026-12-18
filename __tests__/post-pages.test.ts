const chain: any = {};
const mockFrom = jest.fn((..._args: unknown[]) => chain);
let mockResponse: any;
jest.mock('../lib/supabase', () => ({ supabase: { from: (...args: unknown[]) => mockFrom(...args) } }));
import { fetchFeedPage, fetchUserPostsPage } from '../lib/feed';

const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const stamp = '2026-12-12T12:00:00.123456+00:00';
const row = (n: number) => ({
  id: id(n), created_at: stamp, caption: `quest ${n}`, completion_ordinal: null,
  neighbourhood: null, author: null, template: null, photos: [],
});
beforeEach(() => {
  mockFrom.mockClear();
  for (const method of ['select', 'is', 'order', 'limit', 'eq', 'or']) chain[method] = jest.fn(() => chain);
  mockResponse = { data: [], error: null };
  chain.then = (resolve: (result: unknown) => void) => resolve(mockResponse);
});

it('looks ahead one row and uses the final displayed tuple, preserving microseconds', async () => {
  mockResponse.data = [row(3), row(2), row(1)];
  const page = await fetchFeedPage({ limit: 2 });
  expect(page.items.map((item) => item.id)).toEqual([id(3), id(2)]);
  expect(page.next).toEqual({ createdAt: stamp, id: id(2) });
  expect(mockFrom).toHaveBeenCalledWith('posts');
  expect(chain.is).toHaveBeenCalledWith('deleted_at', null);
  expect(chain.order.mock.calls).toEqual([['created_at', { ascending: false }], ['id', { ascending: false }]]);
  expect(chain.limit).toHaveBeenCalledWith(3);
  expect(chain.eq).not.toHaveBeenCalled();
});

it('continues strictly before the timestamp/ID tuple under the same author filter', async () => {
  mockResponse.data = [row(1)];
  const page = await fetchUserPostsPage('author', { after: { createdAt: stamp, id: id(2) }, limit: 2 });
  expect(chain.eq).toHaveBeenCalledWith('user_id', 'author');
  expect(chain.or).toHaveBeenCalledWith(`created_at.lt."${stamp}",and(created_at.eq."${stamp}",id.lt.${id(2)})`);
  expect(page.items[0].id).toBe(id(1));
  expect(page.next).toBeNull();
  chain.eq.mockClear();
  await fetchUserPostsPage('');
  expect(chain.eq).toHaveBeenCalledWith('user_id', ''); // never broaden an empty author to the whole feed
});

it('does not offer a dead-end continuation on an exactly-full final page', async () => {
  mockResponse.data = [row(2), row(1)];
  expect((await fetchFeedPage({ limit: 2 })).next).toBeNull();
  mockResponse.data = null;
  expect(await fetchFeedPage()).toEqual({ items: [], next: null });
});

it('propagates failed reads instead of calling them an empty final page', async () => {
  mockResponse = { data: null, error: new Error('offline') };
  await expect(fetchFeedPage()).rejects.toThrow('offline');
});

it.each([
  { createdAt: stamp, id: 'bad),id.gt.0' },
  { createdAt: `${stamp}),id.gt.0`, id: id(2) },
  { createdAt: 'not a date', id: id(2) },
])('rejects malformed cursors before building a filter (%j)', async (after) => {
  await expect(fetchFeedPage({ after })).rejects.toThrow('Invalid post cursor');
  expect(mockFrom).not.toHaveBeenCalled();
});
