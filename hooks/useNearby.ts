import { useCallback, useEffect, useRef } from 'react';
import { fetchNearby } from '../lib/feed';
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
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const fetchItems = useCallback(async () => {
    const scope = identity.current;
    if (!coords.current) {
      if (attempted.current) throw new NeedsLocation();
      attempted.current = true;
      const located = await getCoords();
      if (located) coords.current = located;
    }
    if (!alive.current || identity.current !== scope) throw new Error('viewer changed during location capture');
    if (!coords.current) throw new NeedsLocation();
    return fetchNearby(coords.current);
  }, []);
  const list = usePostList('nearby', enabled, fetchItems);
  const reload = useCallback(() => {
    attempted.current = false;
    coords.current = null;
    return list.reload();
  }, [list.reload]);
  const status: NearbyStatus = list.status === 'error' && list.error instanceof NeedsLocation ? 'needsLocation' : list.status;
  return { items: list.items, status, reload, refresh: list.refresh };
}
