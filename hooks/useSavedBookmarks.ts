import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchSavedBookmarks, type SavedBookmark } from '../lib/bookmarks';
import type { TimestampCursor } from '../lib/cursors';

type State = {
  owner: string; bookmarks: SavedBookmark[]; status: 'loading' | 'ready' | 'error';
  next: TimestampCursor | null; loadingMore: boolean; moreError: boolean;
};
const empty = (owner: string): State => ({ owner, bookmarks: [], status: 'loading', next: null, loadingMore: false, moreError: false });

/** Mounted only after auth restoration. Identity and request guards still apply independently
 * of the route's account key, so old callbacks/pages cannot restore a removed bookmark row. */
export function useSavedBookmarks(owner: string) {
  const [state, setState] = useState<State>(() => empty(owner));
  const stateRef = useRef(state);
  stateRef.current = state;
  const currentOwner = useRef(owner);
  currentOwner.current = owner;
  const alive = useRef(true);
  const version = useRef(0);
  const moreFlight = useRef<object | null>(null);
  useEffect(() => { alive.current = true; return () => { alive.current = false; version.current++; }; }, []);

  const reload = useCallback(async () => {
    if (!alive.current || currentOwner.current !== owner) return;
    const request = ++version.current;
    moreFlight.current = null;
    setState(empty(owner));
    try {
      const page = await fetchSavedBookmarks(owner);
      if (alive.current && currentOwner.current === owner && version.current === request) {
        setState({ owner, ...page, status: 'ready', loadingMore: false, moreError: false });
      }
    } catch {
      if (alive.current && currentOwner.current === owner && version.current === request) {
        setState({ ...empty(owner), status: 'error' });
      }
    }
  }, [owner]);
  useEffect(() => { void reload(); }, [reload]);

  const loadMore = useCallback(async () => {
    const current = stateRef.current;
    if (!alive.current || currentOwner.current !== owner || current.owner !== owner || current.status !== 'ready' || !current.next || moreFlight.current) return;
    const operation = {};
    moreFlight.current = operation;
    const request = ++version.current;
    setState((prev) => ({ ...prev, loadingMore: true, moreError: false }));
    try {
      const page = await fetchSavedBookmarks(owner, { after: current.next });
      if (alive.current && currentOwner.current === owner && version.current === request) {
        setState((prev) => {
          const seen = new Set(prev.bookmarks.map((bookmark) => bookmark.id));
          const additions = page.bookmarks.filter((bookmark) => {
            if (seen.has(bookmark.id)) return false;
            seen.add(bookmark.id);
            return true;
          });
          return { ...prev, bookmarks: [...prev.bookmarks, ...additions], next: page.next, loadingMore: false, moreError: false };
        });
      }
    } catch {
      if (alive.current && currentOwner.current === owner && version.current === request) {
        setState((prev) => ({ ...prev, loadingMore: false, moreError: true }));
      }
    } finally {
      if (moreFlight.current === operation) moreFlight.current = null;
    }
  }, [owner]);

  const removed = useCallback((id: string, savedAgain = false) => {
    if (!alive.current || currentOwner.current !== owner) return;
    // Another device/page may have explicitly saved a NEW row after our DELETE. Re-read
    // from the head, rather than claiming an empty list or deleting that newer bookmark.
    if (savedAgain) { void reload(); return; }
    version.current++; // Any older list/page reply may still contain the now-removed bookmark.
    moreFlight.current = null;
    setState((prev) => ({ ...prev, bookmarks: prev.bookmarks.filter((bookmark) => bookmark.id !== id), loadingMore: false, moreError: false }));
  }, [owner, reload]);

  return { ...(state.owner === owner ? state : empty(owner)), reload, loadMore, removed };
}
