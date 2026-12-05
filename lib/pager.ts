import { useEffect, useRef } from 'react';
import { Platform, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';

/**
 * Web-only fixes shared by every horizontal `pagingEnabled` pager (front door, `you`, quest sheet).
 * Native needs neither, so both are inert there.
 */

const IS_WEB = Platform.OS === 'web';

/**
 * react-native-web wraps each `pagingEnabled` child in a snap container. Without a fill, the page
 * sizes to its content, the vertical ScrollView inside it grows to full height, and the
 * horizontal pager (overflow-y: hidden) clips it, so the page can't scroll on web at all.
 */
export const PAGER_PAGE_WEB = IS_WEB ? { flex: 1 } : null;

/** Long enough to outlast a smooth-scroll's event stream, short enough to feel immediate. */
const SETTLE_MS = 120;

type ScrollEvent = NativeSyntheticEvent<NativeScrollEvent>;

/**
 * react-native-web never emits `onMomentumScrollEnd` — its ScrollView only reports `onScroll`.
 * The pagers decide which page is current (and therefore which pages are mounted) in that
 * callback, so on web a swipe moved the page but never told anyone: the next page over stayed
 * unmounted and blank, and the tab rail kept the old label selected.
 *
 * Returns an `onScroll` listener that calls `onSettle` once scrolling has been quiet for
 * SETTLE_MS, with the same event shape `onMomentumScrollEnd` delivers. `undefined` on native,
 * where the real momentum event already does the job.
 */
export function useWebPageSettle(onSettle: (e: ScrollEvent) => void) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef(onSettle);
  latest.current = onSettle;

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  if (!IS_WEB) return undefined;

  return (e: ScrollEvent) => {
    // Read the offset now: the event object isn't guaranteed to survive until the timer fires.
    const x = e.nativeEvent.contentOffset.x;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = null;
      latest.current({ nativeEvent: { contentOffset: { x, y: 0 } } } as ScrollEvent);
    }, SETTLE_MS);
  };
}
