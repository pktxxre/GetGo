import { useCallback, useEffect, useRef } from 'react';
import { fetchNearbyPage, type NearbyCursor } from '../lib/feed';
import { getCoords } from '../lib/location';
import { usePostList } from './usePostList';
import { useViewerScope } from './useViewerScope';

export type NearbyStatus = 'idle' | 'loading' | 'ready' | 'error' | 'needsLocation';
class NeedsLocation extends Error {}

/** Lazy, viewer-scoped nearby data. Reuse an opted-in device location for auth changes;
 * only an explicit retry can request location again after a denial/in-flight interruption. */
export function useNearby(enabled: boolean) {
  const viewer = useViewerScope();
  const identity = useRef(viewer.key);
  identity.current = viewer.key;
  const alive = useRef(true);
  const attempted = useRef(false);
  const coords = useRef<{ lon: number; lat: number } | null>(null);
  const generation = useRef(0);
  const capture = useRef<{ scope: string; generation: number; promise: ReturnType<typeof getCoords> } | null>(null);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const fetchItems = useCallback(async (_: string, after?: NearbyCursor) => {
    const scope = identity.current;
    const revision = generation.current;
    if (!coords.current) {
      if (!capture.current || capture.current.scope !== scope || capture.current.generation !== revision) {
        if (attempted.current) throw new NeedsLocation();
        attempted.current = true;
        capture.current = { scope, generation: revision, promise: getCoords() };
      }
      const located = await capture.current.promise;
      if (!alive.current || identity.current !== scope || generation.current !== revision) throw new Error('nearby location capture superseded');
      capture.current = null;
      if (located) coords.current = { ...located };
    }
    if (!alive.current || identity.current !== scope || generation.current !== revision) throw new Error('nearby location capture superseded');
    if (!coords.current) throw new NeedsLocation();
    return fetchNearbyPage(coords.current, { after });
  }, []);
  const list = usePostList('nearby', enabled, fetchItems);
  const reload = useCallback(() => {
    if (!alive.current || identity.current !== viewer.key) return Promise.resolve();
    generation.current++;
    attempted.current = false;
    capture.current = null;
    coords.current = null;
    return list.reload();
  }, [list.reload, viewer.key]);
  const status: NearbyStatus = list.status === 'error' && list.error instanceof NeedsLocation ? 'needsLocation' : list.status;
  return { ...list, status, reload };
}
