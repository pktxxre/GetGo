const mockUser = jest.fn();
const chain: any = {};
const mockFrom = jest.fn((..._args: any[]) => chain);
jest.mock('../lib/supabase', () => ({ supabase: { auth: { getUser: (...args: any[]) => mockUser(...args) }, from: (...args: any[]) => mockFrom(...args) } }));
import { fetchMyHandle, claimHandle } from '../lib/profile';

beforeEach(() => {
  mockUser.mockReset().mockResolvedValue({ data: { user: { id: 'u1' } }, error: null });
  mockFrom.mockClear();
  chain.select = jest.fn(() => chain); chain.eq = jest.fn(() => chain);
  chain.maybeSingle = jest.fn().mockResolvedValue({ data: { handle: null }, error: null });
  chain.update = jest.fn(() => chain);
});
it('only a readable profile with a null handle means first-time onboarding', async () => {
  expect(await fetchMyHandle('u1')).toBeNull();
  expect(chain.eq).toHaveBeenCalledWith('id', 'u1');
});
it('does not mistake an auth lookup failure for an unclaimed handle', async () => {
  mockUser.mockResolvedValue({ data: { user: null }, error: new Error('auth unavailable') });
  await expect(fetchMyHandle('u1')).rejects.toThrow('auth unavailable');
  expect(mockFrom).not.toHaveBeenCalled();
});
it('does not mistake a missing profile row for an unclaimed handle', async () => {
  chain.maybeSingle.mockResolvedValue({ data: null, error: null });
  await expect(fetchMyHandle('u1')).rejects.toThrow();
});
it('rejects a different signed-in user before reading or claiming a profile', async () => {
  await expect(fetchMyHandle('other')).rejects.toThrow();
  await expect(claimHandle('mara', 'other')).rejects.toThrow();
  expect(mockFrom).not.toHaveBeenCalled();
});
it('propagates profile transport errors instead of requesting a new handle', async () => {
  chain.maybeSingle.mockResolvedValue({ data: null, error: new Error('profile offline') });
  await expect(fetchMyHandle('u1')).rejects.toThrow('profile offline');
});
