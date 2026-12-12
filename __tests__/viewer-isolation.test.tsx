import { act, renderHook, waitFor } from '@testing-library/react-native';
import type { FeedItem } from '../lib/feed';
import type { QuestDetail } from '../lib/quest';
let mockUid: string | null = 'owner-a';
let mockInitializing = false;
const mockFeed = jest.fn();
const mockProfile = jest.fn();
const mockSaved = jest.fn();
const mockNearby = jest.fn();
const mockQuest = jest.fn();
const mockCoords = jest.fn();
jest.mock('../lib/auth', () => ({ useSession: () => ({ session: mockUid ? { user: { id: mockUid } } : null, initializing: mockInitializing }) }));
jest.mock('../lib/feed', () => ({
  fetchFeedPage: async (...a: any[]) => ({ items: await mockFeed(...a), next: null }), fetchUserPostsPage: async (...a: any[]) => ({ items: await mockProfile(...a), next: null }),
  fetchSavedQuestsPage: async (...a: any[]) => ({ items: await mockSaved(...a), next: null }), fetchNearbyPage: async (...a: any[]) => ({ items: await mockNearby(...a), next: null }),
}));
jest.mock('../lib/quest', () => ({ fetchQuest: (...a: any[]) => mockQuest(...a) }));
jest.mock('../lib/location', () => ({ getCoords: (...a: any[]) => mockCoords(...a) }));
import { useFeed } from '../hooks/useFeed';
import { useUserPosts } from '../hooks/useUserPosts';
import { useNearby } from '../hooks/useNearby';
import { useQuest } from '../hooks/useQuest';

const item: FeedItem = { id: 'private-a', caption: 'only A can read this', ordinal: null, handle: 'a', neighbourhood: null, photo: null };
const quest = { id: 'private-a', authorId: 'owner-a', caption: item.caption } as QuestDetail;
beforeEach(() => {
  mockUid = 'owner-a'; mockInitializing = false;
  mockFeed.mockReset().mockResolvedValue([item]); mockProfile.mockReset().mockResolvedValue([item]);
  mockSaved.mockReset().mockResolvedValue([item]); mockNearby.mockReset().mockResolvedValue([item]);
  mockQuest.mockReset().mockResolvedValue(quest); mockCoords.mockReset().mockResolvedValue({ lon: -0.1, lat: 51.5 });
});

it('drops loaded feed rows immediately on sign-out, even when the new query cannot finish', async () => {
  const { result, rerender } = renderHook(() => useFeed());
  await waitFor(() => expect(result.current.status).toBe('ready'));
  mockFeed.mockImplementation(() => new Promise(() => {}));
  mockUid = null; rerender({});
  expect(result.current.items).toEqual([]);
});

it('rechecks the same profile when the viewer changes, not only when the author changes', async () => {
  const { result, rerender } = renderHook(() => useUserPosts('owner-a'));
  await waitFor(() => expect(result.current.status).toBe('ready'));
  mockProfile.mockImplementation(() => new Promise(() => {}));
  mockUid = 'viewer-b'; rerender({});
  expect(result.current.items).toEqual([]);
  expect(mockProfile).toHaveBeenCalledTimes(2);
});

it('clears an open quest before a different viewer’s RLS lookup resolves', async () => {
  const { result, rerender } = renderHook(() => useQuest('private-a'));
  await waitFor(() => expect(result.current.status).toBe('ready'));
  mockQuest.mockImplementation(() => new Promise(() => {}));
  mockUid = null; rerender({});
  expect(result.current.quest).toBeNull();
  expect(result.current.status).toBe('loading');
});

it('invalidates nearby rows without requesting location permission again on sign-out', async () => {
  const { result, rerender } = renderHook(() => useNearby(true));
  await waitFor(() => expect(result.current.status).toBe('ready'));
  mockNearby.mockImplementation(() => new Promise(() => {}));
  mockUid = null; rerender({});
  expect(result.current.items).toEqual([]);
  expect(mockCoords).toHaveBeenCalledTimes(1);
});

it('cannot repopulate the new viewer’s feed with an old in-flight refresh', async () => {
  const { result, rerender } = renderHook(() => useFeed());
  await waitFor(() => expect(result.current.status).toBe('ready'));
  let finish!: (items: FeedItem[]) => void;
  mockFeed.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  let old!: Promise<void>;
  act(() => { old = result.current.refresh(); });
  mockUid = null; mockFeed.mockResolvedValue([]); rerender({});
  await waitFor(() => expect(result.current.status).toBe('ready'));
  await act(async () => { finish([item]); await old; });
  expect(result.current.items).toEqual([]);
});

it('preserves ready data on same-viewer refresh failure, but never on a new viewer’s failure', async () => {
  const { result, rerender } = renderHook(() => useFeed());
  await waitFor(() => expect(result.current.status).toBe('ready'));
  mockFeed.mockRejectedValue(new Error('offline'));
  await act(async () => { await result.current.refresh(); });
  expect(result.current.items).toEqual([item]);
  expect(result.current.status).toBe('ready');
  mockUid = null; rerender({});
  await waitFor(() => expect(result.current.status).toBe('error'));
  expect(result.current.items).toEqual([]);
});

it('waits for auth restoration instead of querying with a temporary anonymous session', async () => {
  mockInitializing = true; mockUid = null;
  const { result, rerender } = renderHook(() => ({ feed: useFeed(), quest: useQuest('private-a'), profile: useUserPosts('owner-a'), nearby: useNearby(false) }));
  expect(mockFeed).not.toHaveBeenCalled(); expect(mockQuest).not.toHaveBeenCalled();
  expect(mockProfile).not.toHaveBeenCalled(); expect(mockCoords).not.toHaveBeenCalled();
  mockUid = 'owner-a'; mockInitializing = false; rerender({});
  await waitFor(() => expect(result.current.quest.status).toBe('ready'));
  expect(mockFeed).toHaveBeenCalledTimes(1); expect(mockProfile).toHaveBeenCalledTimes(1);
  expect(mockCoords).not.toHaveBeenCalled();
});

it('does not refetch or hide content for token refresh with the same viewer ID', async () => {
  const { result, rerender } = renderHook(() => useFeed());
  await waitFor(() => expect(result.current.status).toBe('ready'));
  rerender({}); // useSession returns a fresh session object, same user ID.
  expect(result.current.items).toEqual([item]);
  expect(mockFeed).toHaveBeenCalledTimes(1);
});

it('rejects a captured old-viewer retry before it can issue a new network request', async () => {
  const { result, rerender } = renderHook(() => useFeed());
  await waitFor(() => expect(result.current.status).toBe('ready'));
  const oldReload = result.current.reload;
  mockUid = null; mockFeed.mockResolvedValue([]); rerender({});
  await waitFor(() => expect(result.current.status).toBe('ready'));
  await act(async () => { await oldReload(); });
  expect(mockFeed).toHaveBeenCalledTimes(2);
  expect(result.current.items).toEqual([]);
});

it('ignores a private quest response that arrives after the new viewer’s not-found response', async () => {
  let finish!: (q: QuestDetail) => void;
  mockQuest.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  const { result, rerender } = renderHook(() => useQuest('private-a'));
  mockUid = null; mockQuest.mockResolvedValueOnce(null); rerender({});
  await waitFor(() => expect(result.current.status).toBe('notFound'));
  await act(async () => finish(quest));
  expect(result.current.quest).toBeNull();
  expect(result.current.status).toBe('notFound');
});

it('keeps nearby lazy across viewer changes and reuses an already opted-in location on selection', async () => {
  const { result, rerender } = renderHook(({ enabled }: { enabled: boolean }) => useNearby(enabled), { initialProps: { enabled: false } });
  expect(mockCoords).not.toHaveBeenCalled();
  rerender({ enabled: true });
  await waitFor(() => expect(result.current.status).toBe('ready'));
  rerender({ enabled: false }); mockUid = null; rerender({ enabled: false });
  expect(result.current.items).toEqual([]);
  expect(result.current.status).toBe('idle');
  expect(mockCoords).toHaveBeenCalledTimes(1);
  mockNearby.mockResolvedValue([]); rerender({ enabled: true });
  await waitFor(() => expect(result.current.status).toBe('ready'));
  expect(mockNearby).toHaveBeenCalledTimes(2);
  expect(mockCoords).toHaveBeenCalledTimes(1);
});

it('only an explicit nearby retry asks for permission again after a denial', async () => {
  mockCoords.mockResolvedValueOnce(null);
  const { result, rerender } = renderHook(() => useNearby(true));
  await waitFor(() => expect(result.current.status).toBe('needsLocation'));
  mockUid = null; rerender({});
  await waitFor(() => expect(result.current.status).toBe('needsLocation'));
  expect(mockCoords).toHaveBeenCalledTimes(1);
  await act(async () => { await result.current.reload(); });
  expect(result.current.status).toBe('ready');
  expect(mockCoords).toHaveBeenCalledTimes(2);
});

it('does not continue into a nearby query after viewer change while location is pending', async () => {
  let finish!: (coords: { lon: number; lat: number }) => void;
  mockCoords.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  const { result, rerender } = renderHook(() => useNearby(true));
  mockUid = null; rerender({});
  await act(async () => finish({ lon: -0.1, lat: 51.5 }));
  expect(mockNearby).not.toHaveBeenCalled();
  await act(async () => { await result.current.reload(); });
  expect(mockNearby).toHaveBeenCalledTimes(1);
});
