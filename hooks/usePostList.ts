import { useCallback, useEffect, useRef, useState } from 'react';
import type { FeedItem } from '../lib/feed';

type Status = 'idle' | 'loading' | 'ready' | 'error';
type State = { owner: string | undefined; items: FeedItem[]; status: Status };

/** Account-scoped log lists. Refresh is additive; stale requests can neither restore a
 * removed tile nor expose a previous account's private posts after an identity change. */
export function usePostList(userId: string | undefined, enabled: boolean, fetchItems: (id: string) => Promise<FeedItem[]>) {
  const [state, setState] = useState<State>({ owner: userId, items: [], status: enabled ? 'loading' : 'idle' });
  const alive = useRef(true);
  const identity = useRef(userId);
  identity.current = userId;
  const sequence = useRef(0);
  const started = useRef({ owner: userId, loaded: false });
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; sequence.current++; started.current.loaded = false; };
  }, []);

  const load = useCallback(async (quiet: boolean) => {
    if (!userId) return;
    started.current = { owner: userId, loaded: true };
    const request = ++sequence.current;
    if (!quiet) setState((prev) => ({ owner: userId, items: prev.owner === userId ? prev.items : [], status: 'loading' }));
    try {
      const items = await fetchItems(userId);
      if (alive.current && identity.current === userId && sequence.current === request) setState({ owner: userId, items, status: 'ready' });
    } catch {
      if (alive.current && identity.current === userId && sequence.current === request) {
        setState((prev) => quiet && prev.owner === userId && prev.status === 'ready'
          ? prev : { owner: userId, items: [], status: 'error' });
      }
    }
  }, [userId, fetchItems]);

  useEffect(() => {
    if (started.current.owner !== userId) {
      sequence.current++;
      started.current = { owner: userId, loaded: false };
    }
    if (enabled && userId && !started.current.loaded) void load(false);
  }, [userId, enabled, load]);

  const reload = useCallback(() => load(false), [load]);
  const refresh = useCallback(() => load(true), [load]);
  // Effects run after paint: never return an old owner's rows for that intervening render.
  const visible = state.owner === userId && userId ? state : { items: [], status: (enabled ? 'loading' : 'idle') as Status };
  return { items: visible.items, status: visible.status, reload, refresh };
}
