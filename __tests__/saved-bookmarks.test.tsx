import { act, fireEvent, render, renderHook, screen, userEvent, waitFor } from '@testing-library/react-native';
import type { SavedBookmark } from '../lib/bookmarks';
const mockFetch = jest.fn(); const mockRemove = jest.fn(); const mockReplace = jest.fn(); const mockPublish = jest.fn();
let mockOwner: string | undefined = 'owner'; let mockInitializing = false;
jest.mock('../lib/auth', () => ({ useSession: () => ({ session: mockOwner ? { user: { id: mockOwner } } : null, initializing: mockInitializing }) }));
jest.mock('expo-router', () => ({ router: { replace: (...args: unknown[]) => mockReplace(...args) }, useRouter: () => ({ canGoBack: () => false, replace: mockReplace }) }));
jest.mock('../lib/bookmarks', () => ({ fetchSavedBookmarks: (...args: unknown[]) => mockFetch(...args), removeSavedBookmark: (...args: unknown[]) => mockRemove(...args) }));
jest.mock('../lib/saveChanges', () => ({ publishSaveChange: (...args: unknown[]) => mockPublish(...args) }));
import SavedScreen from '../app/saved';
import { useSavedBookmarks } from '../hooks/useSavedBookmarks';
const a: SavedBookmark = { id: 'a', templateId: 'ta', title: 'quiet corner', createdAt: '2025-09-10T12:00:00Z' };
const b: SavedBookmark = { id: 'b', templateId: 'tb', title: 'another quest', createdAt: '2025-09-09T12:00:00Z' };
const cursor = { id: 'a', createdAt: a.createdAt };
const page = (bookmarks = [a], next: typeof cursor | null = null) => ({ bookmarks, next });
const pending = <T,>() => { let resolve!: (value: T) => void; const promise = new Promise<T>((yes) => { resolve = yes; }); return { promise, resolve }; };
const removeA = () => fireEvent.press(screen.getByLabelText('remove quiet corner from saved'));
beforeEach(() => {
  mockOwner = 'owner'; mockInitializing = false;
  mockFetch.mockReset().mockResolvedValue(page()); mockRemove.mockReset().mockResolvedValue(null);
  mockReplace.mockReset(); mockPublish.mockReset();
});
it('gates restoration/anonymous cold links and gives an authenticated cold link a way back', async () => {
  mockOwner = undefined; mockInitializing = true;
  const view = render(<SavedScreen />); expect(mockFetch).not.toHaveBeenCalled(); expect(mockReplace).not.toHaveBeenCalled();
  mockInitializing = false; view.rerender(<SavedScreen />); expect(mockReplace).toHaveBeenCalledWith('/');
  mockOwner = 'owner'; view.rerender(<SavedScreen />); await screen.findByText('quiet corner');
  fireEvent.press(screen.getByLabelText('go back')); expect(mockReplace).toHaveBeenLastCalledWith('/you');
});
it('shows the real saved date, explicitly confirms/cancels, and only removes an acknowledged bookmark', async () => {
  const user = userEvent.setup();
  mockFetch.mockResolvedValue(page([a, b])); render(<SavedScreen />); await screen.findByText('quiet corner');
  expect(screen.getByText('SAVED · 10 SEPT 2025')).toBeTruthy();
  await user.press(screen.getByLabelText('remove quiet corner from saved'));
  expect(mockRemove).not.toHaveBeenCalled(); await user.press(screen.getByText('keep it'));
  await user.press(screen.getByLabelText('remove quiet corner from saved'));
  await user.press(screen.getByLabelText('remove quiet corner from saved'));
  await waitFor(() => expect(screen.queryByText('quiet corner')).toBeNull());
  expect(screen.getByText('another quest')).toBeTruthy(); expect(mockRemove).toHaveBeenCalledWith('owner', a);
  expect(mockPublish).toHaveBeenCalledWith({ userId: 'owner', templateId: 'ta', saved: false });
});
it('keeps an uncertain result and hides cancellation, then retries the same row', async () => {
  mockRemove.mockRejectedValueOnce(new Error('lost reply')); render(<SavedScreen />); await screen.findByText('quiet corner');
  removeA(); removeA(); await screen.findByText('couldn’t confirm removal — try again.');
  expect(screen.queryByText('keep it')).toBeNull(); expect(screen.getByText('quiet corner')).toBeTruthy();
  expect(mockPublish).not.toHaveBeenCalled(); removeA(); await screen.findByText('NOTHING SAVED');
  expect(mockRemove.mock.calls).toEqual([['owner', a], ['owner', a]]);
});
it('coalesces duplicate writes and never removes a row before acknowledgement', async () => {
  const write = pending<string | null>(); mockRemove.mockReturnValueOnce(write.promise);
  render(<SavedScreen />); await screen.findByText('quiet corner'); removeA();
  act(() => { removeA(); removeA(); }); expect(mockRemove).toHaveBeenCalledTimes(1); expect(screen.getByText('quiet corner')).toBeTruthy();
  await act(async () => write.resolve(null)); expect(screen.getByText('NOTHING SAVED')).toBeTruthy();
});
it('detects an intervening resave, publishes its real date and reloads rather than claiming an empty log', async () => {
  const newer = { ...a, id: 'new-a', createdAt: '2026-12-12T12:00:00Z' };
  mockRemove.mockResolvedValueOnce(newer.createdAt);
  render(<SavedScreen />); await screen.findByText('quiet corner'); mockFetch.mockResolvedValueOnce(page([newer]));
  removeA(); removeA(); await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(2));
  await screen.findByText('quiet corner'); expect(screen.queryByText('NOTHING SAVED')).toBeNull();
  expect(mockPublish).toHaveBeenCalledWith({ userId: 'owner', templateId: 'ta', saved: true, savedAt: newer.createdAt });
});
it('has read retry and a generic label when the template title is unavailable', async () => {
  mockFetch.mockRejectedValueOnce(new Error('offline')); render(<SavedScreen />);
  await screen.findByText('couldn’t load your saved quests — try again.'); expect(screen.queryByText('NOTHING SAVED')).toBeNull();
  mockFetch.mockResolvedValueOnce(page([{ ...a, title: null }])); fireEvent.press(screen.getByText('try again'));
  await screen.findByText('saved quest'); expect(screen.getByLabelText('remove saved quest from saved')).toBeTruthy();
});
it('drops old rows/confirmations immediately on account switch and ignores abandoned mutation outcomes', async () => {
  const write = pending<string | null>(); mockRemove.mockReturnValueOnce(write.promise);
  const view = render(<SavedScreen />); await screen.findByText('quiet corner'); removeA(); removeA();
  mockOwner = 'new-owner'; mockFetch.mockResolvedValueOnce(page([b])); view.rerender(<SavedScreen />);
  expect(screen.queryByText('quiet corner')).toBeNull(); await screen.findByText('another quest');
  await act(async () => write.resolve(null)); expect(screen.getByText('another quest')).toBeTruthy(); expect(mockPublish).not.toHaveBeenCalled();
});
it('keeps loaded rows after page failure and retries the same tuple without duplicates', async () => {
  mockFetch.mockResolvedValueOnce(page([a], cursor)).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(page([a, b]));
  render(<SavedScreen />); fireEvent.press(await screen.findByLabelText('load more saved bookmarks'));
  await screen.findByText('couldn’t load more saved quests — try again.'); expect(screen.getByText('quiet corner')).toBeTruthy();
  fireEvent.press(screen.getByLabelText('load more saved bookmarks')); await screen.findByText('another quest');
  expect(screen.getAllByText('quiet corner')).toHaveLength(1);
  expect(mockFetch.mock.calls).toEqual([['owner'], ['owner', { after: cursor }], ['owner', { after: cursor }]]);
});
it('a late page cannot restore an acknowledged removal; retry still uses the original boundary', async () => {
  const later = pending<ReturnType<typeof page>>(); mockFetch.mockResolvedValueOnce(page([a], cursor)).mockReturnValueOnce(later.promise);
  const { result } = renderHook(() => useSavedBookmarks('owner')); await waitFor(() => expect(result.current.status).toBe('ready'));
  let flight!: Promise<void>; act(() => { flight = result.current.loadMore(); });
  act(() => result.current.removed('a'));
  await act(async () => { later.resolve(page([a, b])); await flight; }); expect(result.current.bookmarks).toEqual([]);
  expect(result.current.next).toEqual(cursor); mockFetch.mockResolvedValueOnce(page([b]));
  await act(async () => { await result.current.loadMore(); }); expect(result.current.bookmarks).toEqual([b]);
});
it('rejects old-account reload/page/remove callbacks before they affect a new owner', async () => {
  mockFetch.mockResolvedValueOnce(page([a], cursor));
  const { result, rerender } = renderHook(({ owner }: { owner: string }) => useSavedBookmarks(owner), { initialProps: { owner: 'owner' } });
  await waitFor(() => expect(result.current.status).toBe('ready'));
  const old = result.current; mockFetch.mockResolvedValueOnce(page([b])); rerender({ owner: 'new-owner' });
  expect(result.current.bookmarks).toEqual([]); await waitFor(() => expect(result.current.status).toBe('ready'));
  await act(async () => { await old.reload(); await old.loadMore(); old.removed('b'); });
  expect(mockFetch).toHaveBeenCalledTimes(2); expect(result.current.bookmarks).toEqual([b]);
});
