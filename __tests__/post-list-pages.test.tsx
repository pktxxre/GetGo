import { act, renderHook, waitFor } from '@testing-library/react-native';
import type { FeedItem, PostCursor, PostPage } from '../lib/feed';
let mockViewer: string | null = 'a';
jest.mock('../lib/auth', () => ({ useSession: () => ({ session: mockViewer ? { user: { id: mockViewer } } : null, initializing: false }) }));
import { usePostList } from '../hooks/usePostList';

const item = (id: string): FeedItem => ({ id, caption: id, ordinal: null, handle: null, neighbourhood: null, photo: null });
const c1: PostCursor = { id: 'cursor-1', createdAt: '2026-12-12T12:00:00Z' };
const c2: PostCursor = { id: 'cursor-2', createdAt: '2026-12-11T12:00:00Z' };
const page = (ids: string[], next: PostCursor | null = null): PostPage => ({ items: ids.map(item), next });
const fetchItems = jest.fn();
beforeEach(() => { mockViewer = 'a'; fetchItems.mockReset().mockResolvedValue(page(['one'], c1)); });

it('retains the loaded page after failure, retries the identical cursor and deduplicates appended rows', async () => {
  const { result } = renderHook(() => usePostList('feed', true, fetchItems));
  await waitFor(() => expect(result.current.status).toBe('ready'));
  fetchItems.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(page(['one', 'two', 'two']));
  await act(async () => { await result.current.loadMore(); });
  expect(result.current).toMatchObject({ items: [item('one')], status: 'ready', moreError: true, hasMore: true });
  await act(async () => { await result.current.loadMore(); });
  expect(result.current.items.map((i) => i.id)).toEqual(['one', 'two']);
  expect(result.current.hasMore).toBe(false);
  expect(result.current.moreError).toBe(false);
  expect(fetchItems.mock.calls).toEqual([['feed'], ['feed', c1], ['feed', c1]]);
});

it('coalesces page taps and lets a newer refresh invalidate a pending page', async () => {
  const { result } = renderHook(() => usePostList('feed', true, fetchItems));
  await waitFor(() => expect(result.current.status).toBe('ready'));
  let finish!: (value: PostPage) => void;
  fetchItems.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  let more!: Promise<void>;
  act(() => { more = result.current.loadMore(); void result.current.loadMore(); });
  expect(fetchItems).toHaveBeenCalledTimes(2);
  expect(result.current.loadingMore).toBe(true);
  fetchItems.mockResolvedValueOnce(page([]));
  await act(async () => { await result.current.refresh(); });
  await act(async () => { finish(page(['removed'])); await more; });
  expect(result.current.items).toEqual([]);
  expect(result.current.loadingMore).toBe(false);
  expect(result.current.hasMore).toBe(false);
});

it('refreshes the loaded window atomically and preserves all pages/cursor when a later refresh page fails', async () => {
  const { result } = renderHook(() => usePostList('feed', true, fetchItems));
  await waitFor(() => expect(result.current.status).toBe('ready'));
  fetchItems.mockResolvedValueOnce(page(['two'], c2));
  await act(async () => { await result.current.loadMore(); });
  let fail!: (error: Error) => void;
  fetchItems.mockResolvedValueOnce(page(['new-first'], c1))
    .mockImplementationOnce(() => new Promise((_, reject) => { fail = reject; }));
  let refreshing!: Promise<void>;
  await act(async () => { refreshing = result.current.refresh(); });
  expect(result.current.items.map((i) => i.id)).toEqual(['one', 'two']);
  expect(result.current.refreshing).toBe(true);
  await act(async () => { await result.current.loadMore(); }); // refresh owns the window
  expect(fetchItems).toHaveBeenCalledTimes(4);
  await act(async () => { fail(new Error('offline')); await refreshing; });
  expect(result.current.items.map((i) => i.id)).toEqual(['one', 'two']);
  expect(result.current.refreshing).toBe(false);
  fetchItems.mockResolvedValueOnce(page(['three']));
  await act(async () => { await result.current.loadMore(); });
  expect(fetchItems).toHaveBeenLastCalledWith('feed', c2);
  expect(result.current.items.map((i) => i.id)).toEqual(['one', 'two', 'three']);
});

it('keeps older loaded quests reachable after a successful focus refresh, but removes deleted rows', async () => {
  const { result } = renderHook(() => usePostList('author', true, fetchItems));
  await waitFor(() => expect(result.current.status).toBe('ready'));
  fetchItems.mockResolvedValueOnce(page(['two'], c2));
  await act(async () => { await result.current.loadMore(); });
  fetchItems.mockResolvedValueOnce(page(['new'], c1)).mockResolvedValueOnce(page(['two']));
  await act(async () => { await result.current.refresh(); });
  expect(result.current.items.map((i) => i.id)).toEqual(['new', 'two']);
  expect(result.current.hasMore).toBe(false);
  expect(fetchItems.mock.calls.slice(-2)).toEqual([['author'], ['author', c1]]);
});

it('clears every loaded page and cursor on viewer change and ignores old page replies/callbacks', async () => {
  const { result, rerender } = renderHook(() => usePostList('feed', true, fetchItems));
  await waitFor(() => expect(result.current.status).toBe('ready'));
  fetchItems.mockResolvedValueOnce(page(['private-older'], c2));
  await act(async () => { await result.current.loadMore(); });
  const oldMore = result.current.loadMore;
  let finish!: (value: PostPage) => void;
  fetchItems.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  let request!: Promise<void>;
  act(() => { request = result.current.loadMore(); });
  fetchItems.mockRejectedValueOnce(new Error('new viewer offline'));
  mockViewer = null; rerender({});
  expect(result.current.items).toEqual([]);
  expect(result.current.hasMore).toBe(false);
  await waitFor(() => expect(result.current.status).toBe('error'));
  await act(async () => { finish(page(['private-late'])); await request; await oldMore(); });
  expect(result.current.items).toEqual([]);
  expect(fetchItems).toHaveBeenCalledTimes(4);
});

it('does not continue a multi-page refresh after unmount', async () => {
  const { result, unmount } = renderHook(() => usePostList('feed', true, fetchItems));
  await waitFor(() => expect(result.current.status).toBe('ready'));
  fetchItems.mockResolvedValueOnce(page(['two'], c2));
  await act(async () => { await result.current.loadMore(); });
  let finish!: (value: PostPage) => void;
  fetchItems.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  let request!: Promise<void>;
  act(() => { request = result.current.refresh(); });
  unmount();
  await act(async () => { finish(page(['new'], c1)); await request; });
  expect(fetchItems).toHaveBeenCalledTimes(3);
});
