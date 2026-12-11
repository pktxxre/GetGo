import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import type { FeedItem } from './feed';
import { useViewerScope } from '../hooks/useViewerScope';

/**
 * The list the quest sheet swipes through.
 *
 * Quest detail is a horizontal carousel — swiping sideways moves to the next quest — so it has
 * to know the *ordering it was opened from*, which only the surface that rendered the grid
 * knows. Whichever grid you tapped (the front door's active tab, your log, someone's profile)
 * publishes its items here, and the sheet reads them back.
 *
 * Why a context and not route params: the ordering can be a hundred ids long, and a deep link
 * carrying a hundred ids in its URL is both absurd and fragile. Params carry the *one* id that
 * identifies the quest; the list is ambient and deliberately lossy — a cold deep link finds an
 * empty list and the sheet is simply a carousel of one, which is correct.
 */
type FeedListValue = {
  items: FeedItem[];
  viewerKey: string;
  /** Publish the list a grid is currently showing. Safe to call on every render. */
  publish: (items: FeedItem[]) => void;
};

const EMPTY: FeedItem[] = [];
const FeedListContext = createContext<FeedListValue>({ items: EMPTY, viewerKey: 'anonymous', publish: () => {} });

export function FeedListProvider({ children }: { children: ReactNode }) {
  const viewer = useViewerScope();
  const currentViewer = useRef(viewer.key);
  currentViewer.current = viewer.key;
  const [snapshot, setSnapshot] = useState({ viewerKey: viewer.key, items: EMPTY });
  // Identity guard: grids call publish from an effect on every items change, and several grids
  // are mounted at once (the pager keeps neighbouring pages alive). Comparing the id sequence
  // stops an unchanged republish from re-rendering every consumer.
  const keyRef = useRef<string>('');

  const publish = useCallback((next: FeedItem[]) => {
    if (!viewer.ready || currentViewer.current !== viewer.key) return;
    const key = `${viewer.key}:${next.map((i) => i.id).join(',')}`;
    if (key === keyRef.current) return;
    keyRef.current = key;
    setSnapshot({ viewerKey: viewer.key, items: next });
  }, [viewer.key, viewer.ready]);

  const items = viewer.ready && snapshot.viewerKey === viewer.key ? snapshot.items : EMPTY;
  const value = useMemo(() => ({ items, viewerKey: viewer.key, publish }), [items, viewer.key, publish]);
  return <FeedListContext.Provider value={value}>{children}</FeedListContext.Provider>;
}

export function useFeedList() {
  return useContext(FeedListContext);
}
