const mockUser = jest.fn();
const mockRpc = jest.fn();
const mockForget = jest.fn();
jest.mock('../lib/supabase', () => ({ supabase: {
  auth: { getUser: (...args: any[]) => mockUser(...args) }, rpc: (...args: any[]) => mockRpc(...args),
} }));
jest.mock('../lib/postRecovery', () => ({ forgetPendingPost: (...args: any[]) => mockForget(...args) }));
import { deletePost } from '../lib/deletePost';

beforeEach(() => {
  mockUser.mockReset().mockResolvedValue({ data: { user: { id: 'u1' } } });
  mockRpc.mockReset().mockResolvedValue({ data: 'p1', error: null });
  mockForget.mockReset().mockResolvedValue(undefined);
});

it('confirms the caller-scoped RPC result before clearing that post’s creation reminder', async () => {
  await deletePost('p1');
  expect(mockRpc).toHaveBeenCalledWith('delete_post', { p_post_id: 'p1' });
  expect(mockForget).toHaveBeenCalledWith('u1', 'p1');
});

it('does not submit when signed out', async () => {
  mockUser.mockResolvedValue({ data: { user: null } });
  await expect(deletePost('p1')).rejects.toThrow('signed in');
  expect(mockRpc).not.toHaveBeenCalled();
});

it('does not clear recovery state on a lost or rejected response', async () => {
  mockRpc.mockResolvedValueOnce({ data: null, error: new Error('network') });
  await expect(deletePost('p1')).rejects.toThrow('network');
  expect(mockForget).not.toHaveBeenCalled();
  await deletePost('p1');
  expect(mockRpc.mock.calls.map(([, args]) => args.p_post_id)).toEqual(['p1', 'p1']);
});

it('does not accept an unconfirmed deletion', async () => {
  mockRpc.mockResolvedValue({ data: 'another-id', error: null });
  await expect(deletePost('p1')).rejects.toThrow('confirm');
  expect(mockForget).not.toHaveBeenCalled();
});

it('does not turn confirmed removal into failure when local reminder cleanup fails', async () => {
  mockForget.mockRejectedValue(new Error('disk'));
  await expect(deletePost('p1')).resolves.toBeUndefined();
});
