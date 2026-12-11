import { useCallback, useEffect, useRef, useState } from 'react';
import type { FeedItem } from '../lib/feed';
import { useViewerScope } from './useViewerScope';

type Status = 'idle' | 'loading' | 'ready' | 'error';
type State = { scope: string; items: FeedItem[]; status: Status; error: unknown };
const EMPTY: FeedItem[] = [];

/** Account-scoped log lists. Refresh is additive; stale requests can neither restore a
 * removed tile nor expose a previous account's private posts after an identity change. */
export function usePostList(userId: string | undefined, enabled: boolean, fetchItems: (id: string) => Promise<FeedItem[]>) {
  const viewer = useViewerScope();
  const scope = JSON.stringify([viewer.key, userId]);
  const [state, setState] = useState<State>({ scope, items: EMPTY, status: enabled ? 'loading' : 'idle', error: null });
  const alive = useRef(true);
  const identity = useRef(scope);
  identity.current = scope;
  const sequence = useRef(0);
  const started = useRef({ scope, loaded: false });
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; sequence.current++; started.current.loaded = false; };
  }, []);

  const load = useCallback(async (quiet: boolean) => {
    if (!alive.current || identity.current !== scope || !viewer.ready || !userId) return;
    started.current = { scope, loaded: true };
    const request = ++sequence.current;
    if (!quiet) setState((prev) => ({ scope, items: prev.scope === scope ? prev.items : EMPTY, status: 'loading', error: null }));
    try {
      const items = await fetchItems(userId);
      if (alive.current && identity.current === scope && sequence.current === request) setState({ scope, items, status: 'ready', error: null });
    } catch (error) {
      if (alive.current && identity.current === scope && sequence.current === request) {
        setState((prev) => quiet && prev.scope === scope && prev.status === 'ready'
          ? prev : { scope, items: EMPTY, status: 'error', error });
      }
    }
  }, [scope, userId, viewer.ready, fetchItems]);

  useEffect(() => {
    if (started.current.scope !== scope) {
      sequence.current++;
      started.current = { scope, loaded: false };
    }
    if (enabled && viewer.ready && userId && !started.current.loaded) void load(false);
  }, [scope, userId, enabled, viewer.ready, load]);

  const reload = useCallback(() => load(false), [load]);
  const refresh = useCallback(() => load(true), [load]);
  // Effects run after paint: never return an old owner's rows for that intervening render.
  const visible = state.scope === scope && userId && viewer.ready ? state : { items: EMPTY, status: (enabled ? 'loading' : 'idle') as Status, error: null };
  return { items: visible.items, status: visible.status, error: visible.error, reload, refresh };
}
