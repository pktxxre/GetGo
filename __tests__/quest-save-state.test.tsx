import { act, renderHook, waitFor } from '@testing-library/react-native';
const mockRead = jest.fn();
const mockSave = jest.fn();
const mockRemove = jest.fn();
const mockMint = jest.fn();
jest.mock('../lib/saves', () => ({
  getSavedAt: (...args: any[]) => mockRead(...args), saveQuest: (...args: any[]) => mockSave(...args),
  unsaveQuest: (...args: any[]) => mockRemove(...args), mintTemplateFromPost: (...args: any[]) => mockMint(...args),
}));
import { useQuestSave } from '../hooks/useQuestSave';

beforeEach(() => {
  mockRead.mockReset().mockResolvedValue('2026-08-12T12:00:00Z');
  mockSave.mockReset().mockResolvedValue('2026-12-12T12:00:00Z');
  mockRemove.mockReset().mockResolvedValue(undefined);
  mockMint.mockReset().mockResolvedValue('minted-t9');
});

it('removes a template bookmark and allows an explicit resave, without toggling on retry', async () => {
  const { result } = renderHook(() => useQuestSave('u1', 'p1', 't1'));
  await waitFor(() => expect(result.current.saved).toBe(true));
  mockRemove.mockRejectedValueOnce(new Error('lost response'));
  await act(async () => { await result.current.remove(); });
  expect(result.current).toMatchObject({ saved: true, savedAt: '2026-08-12T12:00:00Z', pendingRemoval: true, error: 'remove' });
  await act(async () => { await result.current.remove(); });
  expect(result.current).toMatchObject({ saved: false, savedAt: null, pendingRemoval: false, error: null });
  expect(mockRemove.mock.calls).toEqual([['u1', 't1'], ['u1', 't1']]);
  expect(mockSave).not.toHaveBeenCalled();
  await act(async () => { await result.current.save(); });
  expect(result.current.saved).toBe(true);
  expect(result.current.savedAt).toBe('2026-12-12T12:00:00Z');
  expect(mockSave).toHaveBeenCalledWith('u1', 't1');
});

it('does not drop the stamp until removal is acknowledged, and coalesces in-flight taps', async () => {
  let finish!: () => void;
  mockRemove.mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; }));
  const { result } = renderHook(() => useQuestSave('u1', 'p1', 't1'));
  await waitFor(() => expect(result.current.saved).toBe(true));
  let request!: Promise<void>;
  act(() => { request = result.current.remove(); void result.current.remove(); });
  expect(result.current.saved).toBe(true);
  expect(result.current.savedAt).toBe('2026-08-12T12:00:00Z');
  expect(result.current.busy).toBe(true);
  expect(mockRemove).toHaveBeenCalledTimes(1);
  await act(async () => { finish(); await request; });
  expect(result.current.saved).toBe(false);
});

it('an old saved-status read cannot resurrect a removed bookmark', async () => {
  const { result } = renderHook(() => useQuestSave('u1', 'p1', 't1'));
  await waitFor(() => expect(result.current.saved).toBe(true));
  let finish!: (savedAt: string | null) => void;
  mockRead.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  let reading!: Promise<void>;
  act(() => { reading = result.current.check(); });
  await act(async () => { await result.current.remove(); });
  await act(async () => { finish('2026-08-12T12:00:00Z'); await reading; });
  expect(result.current.saved).toBe(false);
});

it('an old unsaved-status read cannot erase a newly acknowledged save', async () => {
  let finish!: (savedAt: string | null) => void;
  mockRead.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  const { result } = renderHook(() => useQuestSave('u1', 'p1', 't1'));
  await act(async () => { await result.current.save(); });
  await act(async () => finish(null));
  expect(result.current.saved).toBe(true);
  expect(result.current.savedAt).toBe('2026-12-12T12:00:00Z');
});

it('immediately hides old account state and ignores its late mutation response', async () => {
  const { result, rerender } = renderHook(({ uid }: { uid: string | undefined }) => useQuestSave(uid, 'p1', 't1'), { initialProps: { uid: 'u1' } });
  await waitFor(() => expect(result.current.saved).toBe(true));
  let finish!: () => void;
  mockRemove.mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; }));
  let request!: Promise<void>;
  act(() => { request = result.current.remove(); });
  rerender({ uid: undefined });
  expect(result.current).toMatchObject({ saved: false, savedAt: null, busy: false, error: null });
  await act(async () => { finish(); await request; });
  expect(result.current).toMatchObject({ saved: false, savedAt: null, busy: false, error: null });
});

it('uses the cached minted template for unsave and resave of a first-of-its-kind post', async () => {
  const { result } = renderHook(() => useQuestSave('u1', 'p1', null));
  await act(async () => { await result.current.save(); });
  await act(async () => { await result.current.remove(); });
  await act(async () => { await result.current.save(); });
  expect(mockMint).toHaveBeenCalledTimes(1);
  expect(mockRemove).toHaveBeenCalledWith('u1', 'minted-t9');
  expect(mockSave.mock.calls).toEqual([['u1', 'minted-t9'], ['u1', 'minted-t9']]);
});

it('cannot carry a late saved-status reply into a different quest', async () => {
  let finish!: (savedAt: string | null) => void;
  mockRead.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }))
    .mockResolvedValueOnce(null);
  const { result, rerender } = renderHook(({ postId, tid }: { postId: string; tid: string }) => useQuestSave('u1', postId, tid), { initialProps: { postId: 'p1', tid: 't1' } });
  rerender({ postId: 'p2', tid: 't2' });
  await act(async () => finish('2026-08-12T12:00:00Z'));
  expect(result.current.saved).toBe(false);
  expect(mockRead).toHaveBeenLastCalledWith('u1', 't2');
});

it('does not send a save after leaving while template minting is in flight', async () => {
  let finish!: (tid: string) => void;
  mockMint.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  const { result, unmount } = renderHook(() => useQuestSave('u1', 'p1', null));
  let request!: Promise<void>;
  act(() => { request = result.current.save(); });
  unmount();
  await act(async () => { finish('minted-t9'); await request; });
  expect(mockSave).not.toHaveBeenCalled();
});

it('exposes read failure and retries the read without issuing a mutation', async () => {
  mockRead.mockRejectedValueOnce(new Error('offline'));
  const { result } = renderHook(() => useQuestSave('u1', 'p1', 't1'));
  await waitFor(() => expect(result.current.error).toBe('read'));
  await act(async () => { await result.current.check(); });
  expect(result.current).toMatchObject({ saved: true, error: null });
  expect(mockSave).not.toHaveBeenCalled();
  expect(mockRemove).not.toHaveBeenCalled();
});

it('shares confirmed changes across completion pages of one template, not across accounts or templates', async () => {
  const { result } = renderHook(() => ({
    a: useQuestSave('u1', 'p1', 't1'), b: useQuestSave('u1', 'p2', 't1'),
    otherAccount: useQuestSave('u2', 'p3', 't1'), otherTemplate: useQuestSave('u1', 'p4', 't2'),
  }));
  await waitFor(() => expect(result.current.b.saved).toBe(true));
  await act(async () => { await result.current.a.remove(); });
  expect(result.current.a.saved).toBe(false);
  expect(result.current.b.saved).toBe(false);
  expect(result.current.otherAccount.saved).toBe(true);
  expect(result.current.otherTemplate.saved).toBe(true);
  await act(async () => { await result.current.a.save(); });
  expect(result.current.a.savedAt).toBe('2026-12-12T12:00:00Z');
  expect(result.current.b.savedAt).toBe('2026-12-12T12:00:00Z');
  expect(result.current.otherAccount.savedAt).toBe('2026-08-12T12:00:00Z');
  expect(result.current.otherTemplate.savedAt).toBe('2026-08-12T12:00:00Z');
});

it('shows no invented date after an uncertain save, then shares the confirmed date on retry', async () => {
  mockRead.mockResolvedValue(null);
  mockSave.mockRejectedValueOnce(new Error('date confirmation lost'));
  const { result } = renderHook(() => ({
    a: useQuestSave('u1', 'p1', 't1'), b: useQuestSave('u1', 'p2', 't1'),
  }));
  await act(async () => {});
  await act(async () => { await result.current.a.save(); });
  expect(result.current.a).toMatchObject({ saved: false, savedAt: null, error: 'save' });
  expect(result.current.b).toMatchObject({ saved: false, savedAt: null, error: null });
  await act(async () => { await result.current.a.save(); });
  expect(result.current.a.savedAt).toBe('2026-12-12T12:00:00Z');
  expect(result.current.b.savedAt).toBe('2026-12-12T12:00:00Z');
});
