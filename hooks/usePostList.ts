import { useCallback, useEffect, useRef, useState } from 'react';
import type { FeedItem, PostCursor, PostPage } from '../lib/feed';
import { useViewerScope } from './useViewerScope';

type Status = 'idle' | 'loading' | 'ready' | 'error';
type State = {
  scope: string; items: FeedItem[]; status: Status; error: unknown;
  next: PostCursor | null; pages: number; loadingMore: boolean; moreError: boolean; refreshing: boolean;
};
const EMPTY: FeedItem[] = [];
const initial = (scope: string, enabled = true): State => ({
  scope, items: EMPTY, status: enabled ? 'loading' : 'idle', error: null,
  next: null, pages: 0, loadingMore: false, moreError: false, refreshing: false,
});
const pageOf = (result: FeedItem[] | PostPage): PostPage => Array.isArray(result) ? { items: result, next: null } : result;
const merge = (a: FeedItem[], b: FeedItem[]) => {
  const seen = new Set(a.map((item) => item.id));
  return [...a, ...b.filter((item) => { if (seen.has(item.id)) return false; seen.add(item.id); return true; })];
};

/** Viewer + target-scoped lists. Nonpaged saved/nearby reads share the same lifecycle. A quiet
 * refresh revalidates the entire loaded page window and commits it atomically, never combining
 * a fresh first page with unverified older rows. Failed refreshes keep the same viewer's data. */
export function usePostList(userId: string | undefined, enabled: boolean, fetchItems: (id: string, after?: PostCursor) => Promise<FeedItem[] | PostPage>) {
  const viewer = useViewerScope();
  const scope = JSON.stringify([viewer.key, userId]);
  const [state, setState] = useState<State>(() => initial(scope, enabled));
  const stateRef = useRef(state);
  stateRef.current = state;
  const alive = useRef(true);
  const identity = useRef(scope);
  identity.current = scope;
  const sequence = useRef(0);
  const flight = useRef<{ scope: string; kind: 'full' | 'more' } | null>(null);
  const started = useRef({ scope, loaded: false });
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; sequence.current++; flight.current = null; started.current.loaded = false; };
  }, []);

  const load = useCallback(async (quiet: boolean) => {
    if (!alive.current || identity.current !== scope || !viewer.ready || !userId) return;
    started.current = { scope, loaded: true };
    const operation = { scope, kind: 'full' as const };
    flight.current = operation; // Supersedes an older load-more request.
    const request = ++sequence.current;
    const previous = stateRef.current;
    const keep = quiet && previous.scope === scope && previous.status === 'ready';
    const pageWindow = keep ? Math.max(1, previous.pages) : 1;
    setState((prev) => keep ? { ...prev, refreshing: true, loadingMore: false, moreError: false } : initial(scope));
    const current = () => alive.current && identity.current === scope && sequence.current === request;
    try {
      let page = pageOf(await fetchItems(userId));
      let items = merge([], page.items);
      let pages = 1;
      while (page.next && pages < pageWindow) {
        if (!current()) return;
        page = pageOf(await fetchItems(userId, page.next));
        items = merge(items, page.items);
        pages++;
      }
      if (current()) setState({ scope, items, next: page.next, pages, status: 'ready', error: null, loadingMore: false, moreError: false, refreshing: false });
    } catch (error) {
      if (current()) setState((prev) => keep
        ? { ...prev, refreshing: false, loadingMore: false }
        : { ...initial(scope), status: 'error', error });
    } finally {
      if (flight.current === operation) flight.current = null;
    }
  }, [scope, userId, viewer.ready, fetchItems]);

  useEffect(() => {
    if (started.current.scope !== scope) {
      sequence.current++;
      started.current = { scope, loaded: false };
    }
    if (enabled && viewer.ready && userId && !started.current.loaded) void load(false);
  }, [scope, userId, enabled, viewer.ready, load]);

  const loadMore = useCallback(async () => {
    const previous = stateRef.current;
    if (!alive.current || identity.current !== scope || !viewer.ready || !userId || previous.scope !== scope || previous.status !== 'ready' || !previous.next || previous.loadingMore || previous.refreshing || flight.current?.scope === scope) return;
    const operation = { scope, kind: 'more' as const };
    flight.current = operation;
    const request = ++sequence.current;
    setState((prev) => ({ ...prev, loadingMore: true, moreError: false }));
    const current = () => alive.current && identity.current === scope && sequence.current === request;
    try {
      const page = pageOf(await fetchItems(userId, previous.next));
      if (current()) setState((prev) => ({ ...prev, items: merge(prev.items, page.items), next: page.next, pages: prev.pages + 1, loadingMore: false, moreError: false }));
    } catch {
      if (current()) setState((prev) => ({ ...prev, loadingMore: false, moreError: true }));
    } finally {
      if (flight.current === operation) flight.current = null;
    }
  }, [scope, userId, viewer.ready, fetchItems]);

  const reload = useCallback(() => load(false), [load]);
  const refresh = useCallback(() => load(true), [load]);
  // Effects run after paint: old viewers' rows, cursor and continuation errors never leak.
  const visible = state.scope === scope && userId && viewer.ready ? state : initial(scope, enabled);
  return { items: visible.items, status: visible.status, error: visible.error, reload, refresh,
    hasMore: visible.next !== null, loadingMore: visible.loadingMore, moreError: visible.moreError, refreshing: visible.refreshing, loadMore };
}
