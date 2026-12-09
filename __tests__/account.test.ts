const mockRpc = jest.fn();
const mockSignOut = jest.fn().mockResolvedValue({ error: null });
const mockClearPendingPosts = jest.fn().mockResolvedValue(undefined);
jest.mock('../lib/postRecovery', () => ({ clearPendingPosts: (...a: any[]) => mockClearPendingPosts(...a) }));
jest.mock('../lib/supabase', () => ({
  supabase: { rpc: (...a: any[]) => mockRpc(...a), auth: {
    signOut: (...a: any[]) => mockSignOut(...a),
    getSession: jest.fn().mockResolvedValue({ data: { session: { user: { id: 'u1' } } } }),
  } },
}));

import { deleteAccount } from '../lib/account';

beforeEach(() => {
  mockRpc.mockReset().mockResolvedValue({ error: null });
  mockSignOut.mockClear();
  mockClearPendingPosts.mockReset().mockResolvedValue(undefined);
});

describe('deleteAccount', () => {
  it('fires the caller-scoped RPC then drops the local session', async () => {
    await deleteAccount();
    expect(mockRpc).toHaveBeenCalledWith('delete_account');
    expect(mockRpc.mock.calls[0].length).toBe(1); // no target arg — only ever your own account
    expect(mockSignOut).toHaveBeenCalled();
    expect(mockClearPendingPosts).toHaveBeenCalledWith('u1');
  });

  it('throws and does NOT sign out when the teardown fails', async () => {
    mockRpc.mockResolvedValue({ error: { message: 'nope' } });
    await expect(deleteAccount()).rejects.toBeTruthy();
    expect(mockSignOut).not.toHaveBeenCalled();
    expect(mockClearPendingPosts).not.toHaveBeenCalled();
  });

  it('still signs out of a successfully deleted account if clearing its local reminders fails', async () => {
    mockClearPendingPosts.mockRejectedValueOnce(new Error('disk unavailable'));
    await deleteAccount();
    expect(mockSignOut).toHaveBeenCalled();
  });
});
