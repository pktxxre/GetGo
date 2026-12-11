const mockFrom = jest.fn();
const mockDelete = jest.fn();
const mockUserFilter = jest.fn();
const mockTemplateFilter = jest.fn();
jest.mock('../lib/supabase', () => ({ supabase: { from: (...args: any[]) => mockFrom(...args) } }));
import { unsaveQuest } from '../lib/saves';

beforeEach(() => {
  mockFrom.mockReset().mockReturnValue({ delete: mockDelete });
  mockDelete.mockReset().mockReturnValue({ eq: mockUserFilter });
  mockUserFilter.mockReset().mockReturnValue({ eq: mockTemplateFilter });
  mockTemplateFilter.mockReset().mockResolvedValue({ error: null });
});

it('removes only the requested owner/template bookmark, never the post or template', async () => {
  await unsaveQuest('u1', 't1');
  expect(mockFrom.mock.calls).toEqual([['saves']]);
  expect(mockDelete).toHaveBeenCalledTimes(1);
  expect(mockUserFilter).toHaveBeenCalledWith('user_id', 'u1');
  expect(mockTemplateFilter).toHaveBeenCalledWith('template_id', 't1');
});

it('propagates a failed deletion rather than claiming the bookmark is gone', async () => {
  mockTemplateFilter.mockResolvedValue({ error: new Error('offline') });
  await expect(unsaveQuest('u1', 't1')).rejects.toThrow('offline');
});
