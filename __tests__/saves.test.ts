const mockFrom = jest.fn();
const mockDelete = jest.fn();
const mockUserFilter = jest.fn();
const mockTemplateFilter = jest.fn();
jest.mock('../lib/supabase', () => ({ supabase: { from: (...args: any[]) => mockFrom(...args) } }));
import { getSavedAt, saveQuest, unsaveQuest } from '../lib/saves';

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

describe('server-dated bookmarks', () => {
  const upsert = jest.fn();
  const select = jest.fn();
  const userFilter = jest.fn();
  const templateFilter = jest.fn();
  const single = jest.fn();
  const originalDate = '2025-08-12T12:00:00+00:00';

  beforeEach(() => {
    mockFrom.mockReturnValue({ upsert, select });
    upsert.mockReset().mockResolvedValue({ error: null });
    select.mockReset().mockReturnValue({ eq: userFilter });
    userFilter.mockReset().mockReturnValue({ eq: templateFilter });
    templateFilter.mockReset().mockReturnValue({ maybeSingle: single });
    single.mockReset().mockResolvedValue({ data: { created_at: originalDate }, error: null });
  });

  it('reads only the requested bookmark date and distinguishes absence from a failed read', async () => {
    expect(await getSavedAt('u1', 't1')).toBe(originalDate);
    expect(select).toHaveBeenCalledWith('created_at');
    expect(userFilter).toHaveBeenCalledWith('user_id', 'u1');
    expect(templateFilter).toHaveBeenCalledWith('template_id', 't1');
    single.mockResolvedValueOnce({ data: null, error: null });
    expect(await getSavedAt('u1', 't1')).toBeNull();
    single.mockResolvedValueOnce({ data: null, error: new Error('offline') });
    await expect(getSavedAt('u1', 't1')).rejects.toThrow('offline');
  });

  it('preserves the stored date on duplicate saves instead of overwriting it with today', async () => {
    expect(await saveQuest('u1', 't1')).toBe(originalDate);
    expect(await saveQuest('u1', 't1')).toBe(originalDate);
    expect(upsert).toHaveBeenLastCalledWith({ user_id: 'u1', template_id: 't1' }, {
      onConflict: 'user_id,template_id', ignoreDuplicates: true,
    });
    expect(upsert.mock.calls[0][0]).not.toHaveProperty('created_at');
  });

  it('retries a committed save after date confirmation fails without replacing its date', async () => {
    single.mockResolvedValueOnce({ data: null, error: new Error('lost confirmation') });
    await expect(saveQuest('u1', 't1')).rejects.toThrow('lost confirmation');
    expect(await saveQuest('u1', 't1')).toBe(originalDate);
    expect(upsert).toHaveBeenCalledTimes(2);
  });

  it('does not report a save if the write failed or the row disappeared before confirmation', async () => {
    upsert.mockResolvedValueOnce({ error: new Error('insert failed') });
    await expect(saveQuest('u1', 't1')).rejects.toThrow('insert failed');
    expect(select).not.toHaveBeenCalled();
    single.mockResolvedValueOnce({ data: null, error: null });
    await expect(saveQuest('u1', 't1')).rejects.toThrow('Could not confirm');
  });

  it.each([undefined, 'not a timestamp'])('rejects malformed dates (%s), never falling back to the device clock', async (created_at) => {
    single.mockResolvedValueOnce({ data: { created_at }, error: null });
    await expect(getSavedAt('u1', 't1')).rejects.toThrow('Invalid saved quest date');
  });
});
