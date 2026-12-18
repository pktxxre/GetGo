import { act, renderHook, waitFor } from '@testing-library/react-native';
import type { FeedItem, NearbyPage } from '../lib/feed';
let mockUid: string | null = 'a';
const mockPage = jest.fn();
const mockCoords = jest.fn();
jest.mock('../lib/auth', () => ({ useSession: () => ({ session: mockUid ? { user: { id: mockUid } } : null, initializing: false }) }));
jest.mock('../lib/feed', () => ({ fetchNearbyPage: (...a: any[]) => mockPage(...a) }));
jest.mock('../lib/location', () => ({ getCoords: (...a: any[]) => mockCoords(...a) }));
import { useNearby } from '../hooks/useNearby';
const origin = { lon: -0.1, lat: 51.5 };
const cursor = { point: 'exact-point', id: 'boundary', ...origin };
const item = (id: string): FeedItem => ({ id, caption: id, photo: null, ordinal: null, neighbourhood: null, handle: null });
const first: NearbyPage = { items: [item('first')], next: cursor };
const second: NearbyPage = { items: [item('second')], next: null };
beforeEach(() => { mockUid = 'a'; mockPage.mockReset().mockResolvedValue(first); mockCoords.mockReset().mockResolvedValue(origin); });

it('stays lazy, reuses the opted-in origin on continuation/retry, and refreshes the whole loaded window', async () => {
  const { result, rerender } = renderHook(({ enabled }: { enabled: boolean }) => useNearby(enabled), { initialProps: { enabled: false } });
  expect(mockCoords).not.toHaveBeenCalled(); expect(mockPage).not.toHaveBeenCalled();
  rerender({ enabled: true }); await waitFor(() => expect(result.current.hasMore).toBe(true));
  mockPage.mockRejectedValueOnce(new Error('offline'));
  await act(async () => { await result.current.loadMore(); });
  expect(result.current.items).toEqual(first.items); expect(result.current.moreError).toBe(true);
  mockPage.mockResolvedValueOnce(second);
  await act(async () => { await result.current.loadMore(); });
  expect(mockPage).toHaveBeenLastCalledWith(origin, { after: cursor });
  expect(result.current.items.map((row) => row.id)).toEqual(['first', 'second']);
  mockPage.mockResolvedValueOnce({ ...first, items: [item('fresh')] }).mockResolvedValueOnce(second);
  await act(async () => { await result.current.refresh(); });
  expect(result.current.items.map((row) => row.id)).toEqual(['fresh', 'second']);
  expect(mockCoords).toHaveBeenCalledTimes(1);
});

it('retries a failed first read without moving its opted-in origin; explicit reload reanchors', async () => {
  mockPage.mockRejectedValueOnce(new Error('offline'));
  const { result } = renderHook(() => useNearby(true));
  await waitFor(() => expect(result.current.status).toBe('error'));
  const moved = { lon: -0.2, lat: 51.5 };
  mockCoords.mockResolvedValue(moved);
  await act(async () => { await result.current.refresh(); });
  expect(result.current.status).toBe('ready');
  expect(mockPage).toHaveBeenLastCalledWith(origin, { after: undefined });
  expect(mockCoords).toHaveBeenCalledTimes(1);
  await act(async () => { await result.current.reload(); });
  expect(mockPage).toHaveBeenLastCalledWith(moved, { after: undefined });
  expect(mockCoords).toHaveBeenCalledTimes(2);
});

it('clears every page on identity change, rejects old captured retries, and reuses an established origin', async () => {
  const { result, rerender } = renderHook(() => useNearby(true));
  await waitFor(() => expect(result.current.status).toBe('ready'));
  const oldReload = result.current.reload;
  let finish!: (page: NearbyPage) => void;
  mockPage.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  let pending!: Promise<void>; act(() => { pending = result.current.loadMore(); });
  mockPage.mockImplementationOnce(() => new Promise(() => {}));
  mockUid = null; rerender({});
  expect(result.current.items).toEqual([]); expect(result.current.hasMore).toBe(false);
  await act(async () => { finish(second); await pending; await oldReload(); });
  expect(result.current.items).toEqual([]); expect(mockCoords).toHaveBeenCalledTimes(1);
  mockPage.mockResolvedValueOnce(first);
  await act(async () => { await result.current.refresh(); });
  expect(mockPage).toHaveBeenLastCalledWith(origin, { after: undefined });
  expect(mockCoords).toHaveBeenCalledTimes(1); // old reload must not clear the new viewer's origin
});

it('an explicit location retry starts a new first page; late old GPS cannot change that origin', async () => {
  let locate!: (coords: typeof origin) => void;
  mockCoords.mockImplementationOnce(() => new Promise((resolve) => { locate = resolve; }));
  const { result } = renderHook(() => useNearby(true));
  const moved = { lon: -0.2, lat: 51.6 };
  mockCoords.mockResolvedValueOnce(moved);
  const movedCursor = { ...cursor, ...moved };
  mockPage.mockResolvedValueOnce({ ...first, next: movedCursor });
  await act(async () => { await result.current.reload(); });
  expect(result.current.status).toBe('ready');
  await act(async () => { locate(origin); });
  mockPage.mockResolvedValueOnce(second);
  await act(async () => { await result.current.loadMore(); });
  expect(mockPage).toHaveBeenLastCalledWith(moved, { after: movedCursor });
  expect(mockPage).toHaveBeenCalledTimes(2);
});

it('coalesces a focus refresh with pending GPS instead of prompting twice or falsely denying location', async () => {
  let locate!: (coords: typeof origin) => void;
  mockCoords.mockImplementationOnce(() => new Promise((resolve) => { locate = resolve; }));
  const { result } = renderHook(() => useNearby(true));
  let refresh!: Promise<void>; act(() => { refresh = result.current.refresh(); });
  expect(mockCoords).toHaveBeenCalledTimes(1);
  await act(async () => { locate(origin); await refresh; });
  expect(result.current.status).toBe('ready');
});
