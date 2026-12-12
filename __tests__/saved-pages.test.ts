const chain: any = {};
const mockFrom = jest.fn((..._args: unknown[]) => chain);
let mockResponse: any;
jest.mock('../lib/supabase', () => ({ supabase: { from: (...args: unknown[]) => mockFrom(...args) } }));
import { fetchSavedQuestsPage } from '../lib/feed';

const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const stamp = '2026-12-12T12:00:00.654321+00:00';
const row = (n: number) => ({
  id: id(n), created_at: stamp,
  template: { title: `saved quest ${n}`, neighbourhood: 'Peckham', posts: [{
    id: `source-${n}`, caption: 'not the saved tile title', neighbourhood: null,
    photos: [{ storage_path: 'https://e2e.getgo.test/photo.png', idx: 0, width: 2, height: 1 }],
  }] },
});
beforeEach(() => {
  mockFrom.mockClear();
  for (const method of ['select', 'eq', 'is', 'order', 'limit', 'or']) chain[method] = jest.fn(() => chain);
  mockResponse = { data: [], error: null };
  chain.then = (resolve: (result: unknown) => void) => resolve(mockResponse);
});

it('pages owned saves by their own tuple and resolves only one visible source per template', async () => {
  mockResponse.data = [row(3), row(2), row(1)];
  const page = await fetchSavedQuestsPage('me', { limit: 2 });
  expect(mockFrom).toHaveBeenCalledWith('saves');
  expect(chain.eq).toHaveBeenCalledWith('user_id', 'me');
  expect(chain.select.mock.calls[0][0]).toContain('template:quest_templates!inner');
  expect(chain.select.mock.calls[0][0]).toContain('posts:posts!inner');
  expect(chain.is).toHaveBeenCalledWith('template.posts.deleted_at', null);
  expect(chain.limit.mock.calls).toEqual([[3], [1, { referencedTable: 'template.posts' }]]);
  expect(chain.order.mock.calls).toEqual([
    ['created_at', { ascending: false }], ['id', { ascending: false }],
    ['completion_ordinal', { ascending: true, nullsFirst: false, referencedTable: 'template.posts' }],
    ['id', { ascending: true, referencedTable: 'template.posts' }],
  ]);
  expect(page.next).toEqual({ createdAt: stamp, id: id(2) }); // bookmark ID, not source-2
  expect(page.items).toHaveLength(2);
  expect(page.items[0]).toEqual({ id: 'source-3', caption: 'saved quest 3', ordinal: null, handle: null,
    neighbourhood: 'Peckham', photo: { uri: 'https://e2e.getgo.test/photo.png', aspectRatio: 2 } });
});

it('continues before the save tuple with intact microseconds and stops on an exactly-full last page', async () => {
  mockResponse.data = [row(2), row(1)];
  const page = await fetchSavedQuestsPage('me', { limit: 2, after: { id: id(3), createdAt: stamp } });
  expect(chain.or).toHaveBeenCalledWith(`created_at.lt."${stamp}",and(created_at.eq."${stamp}",id.lt.${id(3)})`);
  expect(page.next).toBeNull();
});

it('distinguishes no visible sources from a failed read and never manufactures a broken tile', async () => {
  expect(await fetchSavedQuestsPage('me')).toEqual({ items: [], next: null });
  mockResponse = { data: null, error: new Error('offline') };
  await expect(fetchSavedQuestsPage('me')).rejects.toThrow('offline');
  const broken = row(1); broken.template.posts = [];
  mockResponse = { data: [broken], error: null };
  await expect(fetchSavedQuestsPage('me')).rejects.toThrow('Missing saved quest source');
});

it('rejects invalid saved cursors before a network read and keeps even empty owner filters explicit', async () => {
  await expect(fetchSavedQuestsPage('me', { after: { id: 'not-a-uuid', createdAt: stamp } })).rejects.toThrow('Invalid save cursor');
  expect(mockFrom).not.toHaveBeenCalled();
  await fetchSavedQuestsPage('');
  expect(chain.eq).toHaveBeenCalledWith('user_id', '');
});
