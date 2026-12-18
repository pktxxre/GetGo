jest.mock('../lib/auth', () => ({ useSession: () => ({ session: null, initializing: false }) }));
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { StrictMode, type ReactNode } from 'react';
import type { FeedItem } from '../lib/feed';
const mockPosts = jest.fn();
const mockSaved = jest.fn();
jest.mock('../lib/feed', () => ({
  fetchUserPostsPage: async (...args: any[]) => ({ items: await mockPosts(...args), next: null }), fetchSavedQuestsPage: async (...args: any[]) => ({ items: await mockSaved(...args), next: null }),
}));
import { useUserPosts } from '../hooks/useUserPosts';
import { useSavedQuests } from '../hooks/useSavedQuests';
const item = (id: string): FeedItem => ({ id, caption: id, ordinal: null, handle: null, neighbourhood: null, photo: null });
beforeEach(() => { mockPosts.mockReset().mockResolvedValue([item('old')]); mockSaved.mockReset().mockResolvedValue([item('saved')]); });

it('quiet refresh removes a deleted post without a loading flash and keeps good content on failure', async () => {
  const { result } = renderHook(() => useUserPosts('u1'));
  await waitFor(() => expect(result.current.status).toBe('ready'));
  mockPosts.mockRejectedValueOnce(new Error('offline'));
  await act(async () => { await result.current.refresh(); });
  expect(result.current.items.map((i) => i.id)).toEqual(['old']);
  expect(result.current.status).toBe('ready');
  let finish!: (items: FeedItem[]) => void;
  mockPosts.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  let refreshing!: Promise<void>;
  act(() => { refreshing = result.current.refresh(); });
  expect(result.current.status).toBe('ready');
  await act(async () => { finish([]); await refreshing; });
  expect(result.current.items).toEqual([]);
});

it('a superseded request cannot bring a removed tile back after refresh', async () => {
  let finishOld!: (items: FeedItem[]) => void;
  mockPosts.mockImplementationOnce(() => new Promise((resolve) => { finishOld = resolve; }));
  const { result } = renderHook(() => useUserPosts('u1'));
  mockPosts.mockResolvedValueOnce([]);
  await act(async () => { await result.current.refresh(); });
  await act(async () => finishOld([item('removed')]));
  expect(result.current.items).toEqual([]);
  expect(result.current.status).toBe('ready');
});

it('immediately hides the previous owner’s private posts and ignores their late reply', async () => {
  const { result, rerender } = renderHook(({ uid }: { uid: string }) => useUserPosts(uid), { initialProps: { uid: 'u1' } });
  await waitFor(() => expect(result.current.status).toBe('ready'));
  let finishOld!: (items: FeedItem[]) => void;
  mockPosts.mockImplementationOnce(() => new Promise((resolve) => { finishOld = resolve; }));
  let old!: Promise<void>;
  act(() => { old = result.current.refresh(); });
  mockPosts.mockImplementationOnce(() => new Promise(() => {}));
  rerender({ uid: 'u2' });
  expect(result.current.items).toEqual([]);
  await act(async () => { finishOld([item('u1-private')]); await old; });
  expect(result.current.items).toEqual([]);
});

it('saved stays lazy, but switching accounts resets its activation and never shows old saves', async () => {
  const { result, rerender } = renderHook(({ uid, enabled }: { uid: string; enabled: boolean }) => useSavedQuests(uid, enabled), { initialProps: { uid: 'u1', enabled: false } });
  expect(mockSaved).not.toHaveBeenCalled();
  rerender({ uid: 'u1', enabled: true });
  await waitFor(() => expect(result.current.status).toBe('ready'));
  rerender({ uid: 'u1', enabled: false });
  rerender({ uid: 'u1', enabled: true });
  expect(mockSaved).toHaveBeenCalledTimes(1);
  rerender({ uid: 'u2', enabled: false });
  expect(result.current.items).toEqual([]);
  expect(result.current.status).toBe('idle');
  rerender({ uid: 'u2', enabled: true });
  await waitFor(() => expect(mockSaved).toHaveBeenCalledWith('u2'));
});

it('a saved focus refresh updates its representative source post and survives offline failure', async () => {
  const { result } = renderHook(() => useSavedQuests('u1', true));
  await waitFor(() => expect(result.current.status).toBe('ready'));
  mockSaved.mockResolvedValueOnce([item('replacement')]);
  await act(async () => { await result.current.refresh(); });
  expect(result.current.items[0].id).toBe('replacement');
  mockSaved.mockRejectedValueOnce(new Error('offline'));
  await act(async () => { await result.current.refresh(); });
  expect(result.current.status).toBe('ready');
  expect(result.current.items[0].id).toBe('replacement');
});

it('still loads when effects are replayed by StrictMode', async () => {
  const { result } = renderHook(() => useUserPosts('u1'), { wrapper: ({ children }: { children: ReactNode }) => <StrictMode>{children}</StrictMode> });
  await waitFor(() => expect(result.current.status).toBe('ready'));
});

it('pages saves by bookmark cursor while retaining laziness and hiding every page on account changes', async () => {
  const c = { id: 'bookmark-boundary', createdAt: '2026-12-12T12:00:00.654321Z' };
  // Override the normal nonpaged test stub to expose the saved-page API's real contract.
  const feed = require('../lib/feed');
  const paged = jest.spyOn(feed, 'fetchSavedQuestsPage');
  paged.mockResolvedValueOnce({ items: [item('source-first')], next: c })
    .mockResolvedValueOnce({ items: [item('source-older')], next: null });
  const { result, rerender } = renderHook(({ uid, enabled }: { uid: string; enabled: boolean }) => useSavedQuests(uid, enabled), { initialProps: { uid: 'u1', enabled: false } });
  expect(paged).not.toHaveBeenCalled();
  rerender({ uid: 'u1', enabled: true });
  await waitFor(() => expect(result.current.hasMore).toBe(true));
  await act(async () => { await result.current.loadMore(); });
  expect(result.current.items.map((row) => row.id)).toEqual(['source-first', 'source-older']);
  expect(paged).toHaveBeenLastCalledWith('u1', { after: c });
  rerender({ uid: 'u2', enabled: false });
  expect(result.current.items).toEqual([]);
  expect(result.current.hasMore).toBe(false);
  expect(result.current.status).toBe('idle');
  paged.mockRestore();
});
