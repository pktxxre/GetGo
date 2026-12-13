const chain: any = {};
const mockFrom = jest.fn((..._args: unknown[]) => chain);
let mockResponse: any;
const mockSavedAt = jest.fn();
jest.mock('../lib/supabase', () => ({ supabase: { from: (...args: unknown[]) => mockFrom(...args) } }));
jest.mock('../lib/saves', () => ({ getSavedAt: (...args: unknown[]) => mockSavedAt(...args) }));
import { fetchSavedBookmarks, removeSavedBookmark } from '../lib/bookmarks';
const stamp = '2025-09-10T12:00:00.654321+00:00';
const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const row = (n: number) => ({ id: id(n), template_id: `template-${n}`, created_at: stamp, template: { title: `saved ${n}` } });
beforeEach(() => {
  mockFrom.mockClear(); mockSavedAt.mockReset().mockResolvedValue(null);
  for (const method of ['select', 'eq', 'order', 'limit', 'or', 'delete']) chain[method] = jest.fn(() => chain);
  mockResponse = { data: [], error: null }; chain.then = (resolve: (value: unknown) => void) => resolve(mockResponse);
});
it('reads all own bookmark metadata, with no source join/content, and looks ahead before mapping', async () => {
  mockResponse.data = [row(3), { ...row(2), template: null }, row(1)];
  expect(await fetchSavedBookmarks('owner', { limit: 2 })).toEqual({ bookmarks: [
    { id: id(3), templateId: 'template-3', title: 'saved 3', createdAt: stamp },
    { id: id(2), templateId: 'template-2', title: null, createdAt: stamp },
  ], next: { id: id(2), createdAt: stamp } });
  expect(chain.select).toHaveBeenCalledWith('id,template_id,created_at,template:quest_templates(title)');
  expect(chain.eq).toHaveBeenCalledWith('user_id', 'owner'); expect(chain.limit).toHaveBeenCalledWith(3);
  expect(chain.order.mock.calls).toEqual([['created_at', { ascending: false }], ['id', { ascending: false }]]);
});
it('continues by exact bookmark tuple, handles final pages and bounds raw request size', async () => {
  mockResponse.data = [row(1)];
  expect((await fetchSavedBookmarks('', { after: { id: id(2), createdAt: stamp }, limit: 1 })).next).toBeNull();
  expect(chain.eq).toHaveBeenCalledWith('user_id', '');
  expect(chain.or).toHaveBeenCalledWith(`created_at.lt."${stamp}",and(created_at.eq."${stamp}",id.lt.${id(2)})`);
  await fetchSavedBookmarks('owner', { limit: 999 }); expect(chain.limit).toHaveBeenLastCalledWith(101);
  await fetchSavedBookmarks('owner', { limit: NaN }); expect(chain.limit).toHaveBeenLastCalledWith(31);
});
it('rejects invalid cursors/dates and surfaces errors rather than an empty list', async () => {
  await expect(fetchSavedBookmarks('owner', { after: { id: 'bad', createdAt: stamp } })).rejects.toThrow('Invalid save cursor');
  expect(mockFrom).not.toHaveBeenCalled();
  mockResponse.data = [{ ...row(1), created_at: 'bad date' }];
  await expect(fetchSavedBookmarks('owner')).rejects.toThrow('Invalid bookmark date');
  mockResponse = { data: null, error: new Error('offline') };
  await expect(fetchSavedBookmarks('owner')).rejects.toThrow('offline');
});
it('deletes only the exact owner/row/template, then confirms current saved state', async () => {
  expect(await removeSavedBookmark('owner', { id: 'bookmark-a', templateId: 'template' })).toBeNull();
  expect(mockFrom.mock.calls).toEqual([['saves']]);
  expect(chain.eq.mock.calls).toEqual([['user_id', 'owner'], ['id', 'bookmark-a'], ['template_id', 'template']]);
  expect(mockSavedAt).toHaveBeenCalledWith('owner', 'template');
});
it('does not confirm a failed DELETE, and retries the same row after an uncertain readback', async () => {
  mockResponse.error = new Error('write failed');
  await expect(removeSavedBookmark('owner', { id: 'a', templateId: 't' })).rejects.toThrow('write failed');
  expect(mockSavedAt).not.toHaveBeenCalled();
  mockResponse.error = null; mockSavedAt.mockRejectedValueOnce(new Error('lost readback'));
  await expect(removeSavedBookmark('owner', { id: 'a', templateId: 't' })).rejects.toThrow('lost readback');
  await removeSavedBookmark('owner', { id: 'a', templateId: 't' });
  expect(chain.eq.mock.calls.filter(([key]: string[]) => key === 'id')).toEqual([['id', 'a'], ['id', 'a'], ['id', 'a']]);
});
it('preserves a newer resave and its actual date instead of publishing an assumed unsaved state', async () => {
  mockSavedAt.mockResolvedValueOnce(stamp);
  expect(await removeSavedBookmark('owner', { id: 'old-a', templateId: 't' })).toBe(stamp);
  expect(chain.eq).toHaveBeenCalledWith('id', 'old-a');
});
