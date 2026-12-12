import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { FeedItem } from '../lib/feed';
let mockParams = { id: 'author', handle: 'theo' };
let mockUid: string | null = 'viewer';
let mockInitializing = false;
let mockFocus: () => void | (() => void);
let mockBlur: (() => void) | undefined;
const mockRefresh = jest.fn();
const mockReload = jest.fn();
const mockRead = jest.fn();
const mockBlock = jest.fn();
const mockUnblock = jest.fn();
const mockPublish = jest.fn();
const mockPush = jest.fn();
let mockPosts: { items: FeedItem[]; status: string; refresh: typeof mockRefresh; reload: typeof mockReload };
jest.mock('expo-router', () => ({
  useLocalSearchParams: () => mockParams,
  useFocusEffect: (callback: () => void | (() => void)) => { mockFocus = callback; },
  router: { push: (...args: unknown[]) => mockPush(...args) },
  useRouter: () => ({ push: jest.fn(), canGoBack: () => false, replace: jest.fn() }),
}));
jest.mock('../lib/auth', () => ({ useSession: () => ({ session: mockUid ? { user: { id: mockUid } } : null, initializing: mockInitializing }) }));
jest.mock('../hooks/useUserPosts', () => ({ useUserPosts: () => mockPosts }));
jest.mock('../hooks/useDelayedLoading', () => ({ useDelayedLoading: (value: boolean) => value }));
jest.mock('../lib/feedList', () => ({ useFeedList: () => ({ publish: mockPublish }) }));
jest.mock('../lib/blocks', () => ({
  fetchIsBlocked: (...args: unknown[]) => mockRead(...args),
  blockUser: (...args: unknown[]) => mockBlock(...args),
  unblockUser: (...args: unknown[]) => mockUnblock(...args),
}));
import UserQuests from '../app/user/[id]';
const item: FeedItem = { id: 'post', caption: 'a real completed quest', photo: null, ordinal: null, neighbourhood: null, handle: 'theo' };
const pending = <T,>() => {
  let resolve!: (value: T) => void; let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};
beforeEach(() => {
  mockBlur = undefined;
  mockParams = { id: 'author', handle: 'theo' }; mockUid = 'viewer'; mockInitializing = false;
  mockRefresh.mockReset().mockResolvedValue(undefined); mockReload.mockReset().mockResolvedValue(undefined);
  mockRead.mockReset().mockResolvedValue(false); mockBlock.mockReset().mockResolvedValue(undefined);
  mockUnblock.mockReset().mockResolvedValue(undefined); mockPublish.mockReset(); mockPush.mockReset();
  mockPosts = { items: [item], status: 'ready', refresh: mockRefresh, reload: mockReload };
});
const ready = () => screen.findByText('block @theo');
const focus = () => act(() => { mockBlur?.(); mockBlur = mockFocus() || undefined; });

it('skips first focus per viewer/author, then quietly refreshes posts and preferences on each return', async () => {
  const view = render(<UserQuests />); await ready();
  focus(); expect(mockRead).toHaveBeenCalledTimes(1); expect(mockRefresh).not.toHaveBeenCalled();
  focus(); await waitFor(() => expect(mockRead).toHaveBeenCalledTimes(2));
  expect(mockRefresh).toHaveBeenCalledTimes(1); expect(mockReload).not.toHaveBeenCalled();
  mockParams = { id: 'another-author', handle: 'theo' }; view.rerender(<UserQuests />); await ready();
  focus(); expect(mockRefresh).toHaveBeenCalledTimes(1);
  mockUid = 'another-viewer'; view.rerender(<UserQuests />); await ready();
  focus(); expect(mockRefresh).toHaveBeenCalledTimes(1);
  focus(); await waitFor(() => expect(mockRead).toHaveBeenLastCalledWith('another-viewer', 'another-author'));
  expect(mockRefresh).toHaveBeenCalledTimes(2);
});

it('reconciles an externally changed block on focus and never publishes that author’s hidden tiles', async () => {
  render(<UserQuests />); await ready(); focus();
  mockRead.mockResolvedValueOnce(true); focus();
  await screen.findByText('you blocked @theo — their quests are hidden from you.');
  expect(screen.queryByText(item.caption!)).toBeNull();
  expect(mockPublish).toHaveBeenLastCalledWith([]);
  mockRead.mockResolvedValueOnce(false); focus();
  await ready(); expect(screen.getByText(item.caption!)).toBeTruthy();
  expect(mockPublish).toHaveBeenLastCalledWith([item]);
});

it('initial preference failure stays unknown, not unblocked or falsely empty, and retry refreshes both reads', async () => {
  mockRead.mockRejectedValueOnce(new Error('offline')); mockPosts.items = [];
  render(<UserQuests />);
  await screen.findByText('couldn’t check your block preference — try again.');
  expect(screen.queryByText('NO QUESTS YET')).toBeNull(); expect(screen.queryByText('block @theo')).toBeNull();
  mockRead.mockResolvedValueOnce(true);
  fireEvent.press(screen.getByRole('button', { name: 'retry block preference' }));
  await screen.findByText(/you blocked @theo/);
  expect(mockRefresh).toHaveBeenCalledTimes(1);
  expect(screen.queryByText('couldn’t check your block preference — try again.')).toBeNull();
});

it('keeps a confirmed block and hides the grid when a quiet preference refresh fails', async () => {
  mockRead.mockResolvedValueOnce(true);
  render(<UserQuests />); await screen.findByText('unblock'); focus();
  mockRead.mockRejectedValueOnce(new Error('offline')); focus();
  await screen.findByText('couldn’t check your block preference — try again.');
  expect(screen.getByText(/you blocked @theo/)).toBeTruthy(); expect(screen.queryByText(item.caption!)).toBeNull();
  mockRead.mockResolvedValueOnce(false);
  fireEvent.press(screen.getByRole('button', { name: 'retry block preference' }));
  await ready(); expect(screen.getByText(item.caption!)).toBeTruthy();
});

it('a quiet read does not move the loaded grid and cannot undo a successful explicit block', async () => {
  render(<UserQuests />); await ready(); focus();
  const lookup = pending<boolean>(); mockRead.mockReturnValueOnce(lookup.promise); focus();
  expect(screen.queryByText('checking block preference…')).toBeNull();
  fireEvent.press(screen.getByText('block @theo')); fireEvent.press(screen.getByText('block them'));
  await screen.findByText('unblock');
  await act(async () => lookup.resolve(false));
  expect(screen.getByText(/you blocked @theo/)).toBeTruthy();
  expect(screen.queryByText('checking block preference…')).toBeNull();
  expect(mockPublish).toHaveBeenLastCalledWith([]);
});

it('does not start a preference refresh while a block mutation is pending', async () => {
  render(<UserQuests />); await ready(); focus();
  const write = pending<void>(); mockBlock.mockReturnValueOnce(write.promise);
  fireEvent.press(screen.getByText('block @theo')); fireEvent.press(screen.getByText('block them'));
  focus(); expect(mockRead).toHaveBeenCalledTimes(1);
  await act(async () => write.resolve());
  expect(screen.getByText('unblock')).toBeTruthy();
});

it('an abandoned A→B→A mutation cannot stall or overwrite the new A preference', async () => {
  const view = render(<UserQuests />); await ready();
  const old = pending<void>(); mockBlock.mockReturnValueOnce(old.promise);
  fireEvent.press(screen.getByText('block @theo')); fireEvent.press(screen.getByText('block them'));
  mockUid = 'b'; view.rerender(<UserQuests />); await ready();
  mockUid = 'viewer'; view.rerender(<UserQuests />); await ready();
  expect(mockRead).toHaveBeenCalledTimes(3);
  await act(async () => old.reject(new Error('abandoned failure')));
  expect(screen.queryByText('couldn’t block — give it another go.')).toBeNull();
  fireEvent.press(screen.getByText('block @theo')); fireEvent.press(screen.getByText('block them'));
  await screen.findByText('unblock'); expect(mockBlock).toHaveBeenCalledTimes(2);
});

it('ignores a pending preference reply after changing author and after unmount', async () => {
  const old = pending<boolean>(); mockRead.mockReturnValueOnce(old.promise);
  const view = render(<UserQuests />);
  mockParams = { id: 'new-author', handle: 'theo' }; view.rerender(<UserQuests />); await ready();
  await act(async () => old.resolve(true)); expect(screen.queryByText('unblock')).toBeNull();
  focus(); const late = pending<boolean>(); mockRead.mockReturnValueOnce(late.promise); focus();
  view.unmount(); const published = mockPublish.mock.calls.length;
  await act(async () => late.reject(new Error('unmounted')));
  expect(mockPublish).toHaveBeenCalledTimes(published);
});

it('waits for auth restoration before reading preferences, and never reads for self or signed-out viewers', async () => {
  mockInitializing = true;
  const view = render(<UserQuests />); expect(mockRead).not.toHaveBeenCalled();
  mockInitializing = false; view.rerender(<UserQuests />); await ready();
  expect(mockRead).toHaveBeenCalledTimes(1);
  mockUid = 'author'; view.rerender(<UserQuests />); focus();
  mockUid = null; view.rerender(<UserQuests />); focus();
  expect(mockRead).toHaveBeenCalledTimes(1); expect(screen.queryByText('block @theo')).toBeNull();
});

it('a post failure retries both initial reads, but never hides an already confirmed block control', async () => {
  mockPosts.status = 'error'; mockRead.mockRejectedValueOnce(new Error('offline'));
  const view = render(<UserQuests />); await act(async () => {});
  mockRead.mockResolvedValueOnce(true);
  fireEvent.press(screen.getByText('try again'));
  await screen.findByText('unblock');
  expect(mockReload).toHaveBeenCalledTimes(1); expect(mockRead).toHaveBeenCalledTimes(2);
  view.rerender(<UserQuests />); expect(screen.getByText(/you blocked @theo/)).toBeTruthy();
});

it('links a confirmed blocked profile to the existing blocked-account manager', async () => {
  mockRead.mockResolvedValueOnce(true);
  render(<UserQuests />); await screen.findByText('unblock');
  fireEvent.press(screen.getByText('manage blocked accounts'));
  expect(mockPush).toHaveBeenCalledWith('/blocked');
});

it('does not replace the foreground carousel after a blurred preference read completes, but republishes on return', async () => {
  render(<UserQuests />); await ready(); focus();
  const read = pending<boolean>(); mockRead.mockReturnValueOnce(read.promise); focus();
  act(() => { mockBlur?.(); });
  const published = mockPublish.mock.calls.length;
  await act(async () => read.resolve(true));
  expect(mockPublish).toHaveBeenCalledTimes(published);
  mockRead.mockReturnValueOnce(new Promise(() => {}));
  focus(); expect(mockPublish).toHaveBeenLastCalledWith([]);
});
