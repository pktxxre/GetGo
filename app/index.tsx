import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  NativeScrollEvent,
  NativeSyntheticEvent,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { color, layout, space, type } from '../theme/tokens';
import { PAGER_PAGE_WEB, useWebPageSettle } from '../lib/pager';
import { useReducedMotion } from '../hooks/useReducedMotion';
import { useFeed } from '../hooks/useFeed';
import { useNearby } from '../hooks/useNearby';
import { useDelayedLoading } from '../hooks/useDelayedLoading';
import { Masonry, columnCountForWidth } from '../components/feed/Masonry';
import { ListContinuation, type ListContinuationState } from '../components/feed/ListContinuation';
import { TabRail } from '../components/feed/TabRail';
import { TilePlaceholder } from '../components/shell/Placeholder';
import { StateScreen } from '../components/shell/StateScreen';
import { BottomNav, NAV_CHIP_HEIGHT } from '../components/shell/BottomNav';
import { AuthSheet } from '../components/auth/AuthSheet';
import { SHELL_COPY } from '../components/shell/copy';
import { useSession } from '../lib/auth';
import { useFeedList } from '../lib/feedList';

// The front door's text tabs (DESIGN.md → Layout → Quest list). Reads like a book index,
// not a toolbar. Only "what's new" (newest-first) and "nearby" are wired; popular/rarest are
// labels for now — they need phase-2 median-relative reception XP.
const TABS = ['what’s new', 'popular', 'rarest', 'nearby'] as const;
const NEARBY_INDEX = TABS.indexOf('nearby');

// Placeholder tiles vary in height so the loading grid reads like the masonry it precedes,
// not a row of identical boxes. Static — a placeholder that moves is a shimmer (banned).
const LOADING_ASPECTS = [0.72, 0.9, 0.8, 0.66, 0.84, 0.76];

export default function QuestList() {
  const [active, setActive] = useState(0);
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const columns = columnCountForWidth(width);

  const { session } = useSession();
  const [showAuth, setShowAuth] = useState(false);

  const pager = useRef<ScrollView>(null);
  const scrollX = useRef(new Animated.Value(0)).current;

  const feed = useFeed();
  // "nearby" is layered alongside the time feed so the default path keeps its focus-refresh.
  // It only fetches (and only prompts for location) once the nearby page is actually reached.
  const isNearby = active === NEARBY_INDEX;
  const nearby = useNearby(isNearby);

  const refresh = feed.refresh;
  const refreshNearby = nearby.refresh;
  const viewerId = session?.user?.id ?? null;
  const visitedNearby = useRef({ viewerId, visited: false });
  if (visitedNearby.current.viewerId !== viewerId) visitedNearby.current = { viewerId, visited: false };
  if (isNearby) visitedNearby.current.visited = true;

  // Publish whatever this tab is showing, so the quest sheet can be swiped through in the same
  // order. Keyed on the *active* tab: swiping the sheet sideways should walk the list you were
  // actually looking at, not whichever grid happens to be mounted beside it.
  const { publish } = useFeedList();
  const visibleItems = isNearby ? nearby.items : feed.items;
  useEffect(() => {
    publish(visibleItems);
  }, [visibleItems, publish]);

  // Keep the pager aligned to the selected tab when the viewport width changes (rotation, iPad
  // split view). Page offsets are absolute pixels, so without this a rotation leaves the pager
  // parked between two pages — and `onMomentumScrollEnd` never fires to correct it.
  useEffect(() => {
    pager.current?.scrollTo({ x: active * width, animated: false });
    scrollX.setValue(active * width);
    // `active` is deliberately not a dependency: this corrects for width changes only, and
    // selecting a tab already scrolls the pager itself.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [width]);


  // Quietly re-fetch when the feed regains focus (e.g. back from posting), so a new post
  // shows without a placeholder flash. Skip the first focus — the initial load already ran.
  const firstFocus = useRef(true);
  useFocusEffect(
    useCallback(() => {
      if (firstFocus.current) {
        firstFocus.current = false;
        return;
      }
      refresh();
      if (visitedNearby.current.visited) refreshNearby();
    }, [refresh, refreshNearby]),
  );


  // While a tab *tap* animates the pager across intermediate pages, those pages must stay
  // mounted or the user watches blank panels fly past. `jumpFrom` widens the mount window to
  // cover the whole travel for the duration of the animation, and is cleared when the scroll
  // settles. The timeout is a backstop: a programmatic scroll that is interrupted mid-flight
  // may never fire `onMomentumScrollEnd`, and a stuck `jumpFrom` would silently pin extra
  // pages in memory.
  const [jumpFrom, setJumpFrom] = useState<number | null>(null);
  const jumpTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (jumpTimer.current) clearTimeout(jumpTimer.current); }, []);

  const endJump = () => {
    if (jumpTimer.current) clearTimeout(jumpTimer.current);
    jumpTimer.current = null;
    setJumpFrom(null);
  };

  /** Should page `i` be mounted right now? Current page ± 1, plus anything being flown over. */
  const shouldMount = (i: number) => {
    const lo = Math.min(active, jumpFrom ?? active) - 1;
    const hi = Math.max(active, jumpFrom ?? active) + 1;
    return i >= lo && i <= hi;
  };

  const reduced = useReducedMotion();
  const goToPage = (index: number) => {
    if (index === active) return;
    setJumpFrom(active);
    if (jumpTimer.current) clearTimeout(jumpTimer.current);
    jumpTimer.current = setTimeout(endJump, 600);
    setActive(index);
    // Reduce motion: cut to the page instead of sliding across the ones in between.
    pager.current?.scrollTo({ x: index * width, animated: !reduced });
  };

  // The pager is the source of truth for which tab is selected — a swipe and a tap both end
  // here, so the rail can never disagree with the page on screen.
  const onPageSettled = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const index = Math.round(e.nativeEvent.contentOffset.x / width);
    if (index !== active) setActive(index);
    endJump();
  };
  const settleOnWeb = useWebPageSettle(onPageSettled);

  const onNav = (key: 'home' | 'post' | 'you') => {
    if (key === 'home') {
      goToPage(0);
      return;
    }
    // `post` opens compose for anyone. Compose gates at the moment of intent — the intent is
    // "post it", not "open the composer" — so a stranger gets to write the thing first and
    // meets the auth sheet on submit. Gating the door instead would move the ask earlier and
    // cost the investment that makes people finish.
    if (key === 'post') {
      router.push('/compose');
      return;
    }
    // `you` has nothing to show without an identity, so it captures one first.
    if (session?.user?.id) router.push('/you');
    else setShowAuth(true);
  };

  // A failed *time feed* load takes the whole surface — retry is the one move that can work
  // (SHELL_SPEC state matrix: Quest list · Error → StateScreen kind="failed"). A nearby failure
  // is handled inline instead, so the tabs stay reachable and the user can switch back.
  if (feed.status === 'error' && !isNearby) {
    return <StateScreen kind="failed" onPrimary={feed.reload} />;
  }

  const countLabel = feed.status === 'ready' ? `LONDON · ${feed.items.length}${feed.hasMore ? '+' : ''} SIDEQUESTS` : 'LONDON';

  return (
    <View style={[styles.root, { paddingTop: insets.top }]}>
      {/* Chrome is now fixed rather than scrolling away: with four swipeable pages under it,
          a header that belongs to page one would slide out from under pages two to four.
          Pinterest pins its header for the same reason. */}
      <View style={styles.column}>
        <View style={styles.chrome}>
          <Text style={styles.wordmark}>getgo</Text>
          <Text style={styles.cityLine}>{countLabel}</Text>
        </View>

        <TabRail
          tabs={TABS}
          activeIndex={active}
          onSelect={goToPage}
          scrollX={scrollX}
          pageWidth={width}
        />
      </View>

      <Animated.ScrollView
        ref={pager as never}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        // Native-driven so the tab underline tracks the finger at 60fps instead of trailing it.
        onScroll={Animated.event([{ nativeEvent: { contentOffset: { x: scrollX } } }], {
          useNativeDriver: true,
          listener: settleOnWeb,
        })}
        scrollEventThrottle={16}
        onMomentumScrollEnd={onPageSettled}
        style={styles.pager}
      >
        {TABS.map((tab, i) => (
          <View key={tab} style={[{ width }, PAGER_PAGE_WEB]}>
            {/* Mount the current page, its immediate neighbours, and anything a tab tap is
                currently animating across. All four pages at once means four masonries and four
                sets of photographs for what is, on three of them, the same feed. */}
            {!shouldMount(i) ? null : (
            <FeedPage
              columns={columns}
              bottomInset={insets.bottom}
              items={i === NEARBY_INDEX ? nearby.items : feed.items}
              status={i === NEARBY_INDEX ? nearby.status : feed.status}
              // A transport retry keeps the opted-in origin. Only denial retry or the
              // ready-state "update location" action should capture a new position.
              reload={i === NEARBY_INDEX ? (nearby.status === 'error' ? nearby.refresh : nearby.reload) : feed.reload}
              isNearby={i === NEARBY_INDEX}
              paging={i === active ? (i === NEARBY_INDEX ? nearby : feed) : undefined}
              pageLabel={tab}
            />
            )}
          </View>
        ))}
      </Animated.ScrollView>

      <BottomNav active="home" onPress={onNav} />

      {/* A stranger tapping `post` or `you` captures identity here, then lands where they meant
          to go — the same auth-at-the-moment-of-intent shape as `save it`. */}
      {showAuth ? (
        <AuthSheet
          title="open your log"
          onClose={() => setShowAuth(false)}
          onAuthed={() => {
            setShowAuth(false);
            router.push('/you');
          }}
        />
      ) : null}
    </View>
  );
}

/** One swipeable page: its own vertical scroll, its own loading/empty/error treatment. */
function FeedPage({
  items,
  status,
  reload,
  columns,
  isNearby,
  bottomInset,
  paging,
  pageLabel,
}: {
  items: ReturnType<typeof useFeed>['items'];
  status: string;
  reload: () => void;
  columns: number;
  isNearby: boolean;
  bottomInset: number;
  paging?: ListContinuationState;
  pageLabel: string;
}) {
  // 'idle' is nearby's pre-fetch tick; treat it as loading so there's no empty flash.
  const showLoading = useDelayedLoading(status === 'loading' || (isNearby && status === 'idle'));
  const loadingColumns = useMemo(
    () =>
      Array.from({ length: columns }, (_, c) => LOADING_ASPECTS.filter((_, i) => i % columns === c)),
    [columns],
  );

  return (
    <ScrollView
      role="tabpanel"
      accessibilityLabel={pageLabel}
      style={styles.page}
      contentContainerStyle={[
        styles.pageContent,
        // Clear the floating nav (46pt tall, sitting above the home indicator) so the last
        // tile is never trapped underneath it.
        { paddingBottom: bottomInset + NAV_CHIP_HEIGHT + space.xxl },
      ]}
      showsVerticalScrollIndicator={false}
    >
      {isNearby && status === 'ready' ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="update nearby location"
          onPress={reload}
          style={styles.locationTarget}
        >
          <Text style={styles.retry}>update location</Text>
        </Pressable>
      ) : null}
      {status === 'ready' && items.length > 0 ? <Masonry items={items} columns={columns} /> : null}
      {status === 'ready' ? <ListContinuation paging={paging} /> : null}

      {/* Empty — its own copy, never `developing…` (S6). Loading and empty need opposite
          reactions, so they must never say the same thing (DESIGN.md → Shell States). */}
      {status === 'ready' && items.length === 0 ? (
        <View style={styles.empty} accessibilityLiveRegion="polite">
          <Text style={styles.emptyLine}>
            {(isNearby ? SHELL_COPY.emptyNearby : SHELL_COPY.emptyFeed).toUpperCase()}
          </Text>
          <Text style={styles.emptyHint}>
            {isNearby ? SHELL_COPY.emptyNearbyBody : SHELL_COPY.emptyFeedBody}
          </Text>
        </View>
      ) : null}

      {/* Nearby needs a location grant, and a nearby fetch can fail — both handled inline (not
          full-screen) so the tabs stay put. Each offers the one move that helps: grant + retry. */}
      {isNearby && (status === 'needsLocation' || status === 'error') ? (
        <View style={styles.empty} accessibilityLiveRegion="polite">
          <Text style={styles.emptyLine}>
            {(status === 'needsLocation' ? SHELL_COPY.nearbyDenied : SHELL_COPY.nearbyError).toUpperCase()}
          </Text>
          {status === 'needsLocation' ? (
            <Text style={styles.emptyHint}>{SHELL_COPY.nearbyDeniedBody}</Text>
          ) : null}
          {/* 12pt line + 16pt slop each side = the 44pt floor (DESIGN.md → Accessibility). */}
          <Pressable onPress={reload} hitSlop={16} accessibilityRole="button" style={styles.retryHit}>
            <Text style={styles.retry}>{SHELL_COPY.retry}</Text>
          </Pressable>
        </View>
      ) : null}

      {/* Loading — a reserved-geometry placeholder grid + one muted mono line. No shimmer. */}
      {showLoading ? (
        <View accessibilityLiveRegion="polite">
          <View style={styles.loadingRow}>
            {loadingColumns.map((aspects, c) => (
              <View key={c} style={styles.loadingColumn}>
                {aspects.map((aspect, i) => (
                  <TilePlaceholder key={i} aspectRatio={aspect} />
                ))}
              </View>
            ))}
          </View>
          <Text style={styles.loadingLine}>{SHELL_COPY.loading}</Text>
        </View>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: color.ground,
  },
  chrome: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    paddingHorizontal: layout.masonryMargin,
    paddingTop: space.sm,
    marginBottom: space.lg,
  },
  wordmark: {
    ...type.wordmark,
    color: color.brand, // green — identity only
  },
  cityLine: {
    ...type.microLabel,
    color: color.inkMuted,
    fontVariant: ['tabular-nums'],
  },
  pager: {
    flex: 1,
  },
  page: {
    flex: 1,
  },
  locationTarget: { minHeight: 44, alignSelf: 'flex-start', justifyContent: 'center', marginBottom: space.sm },
  // DESIGN.md → Grid: max content width 1180. The pages stay full-width so paging still moves
  // by one viewport; the chrome and the grid inside them share one centred column. A no-op on
  // phones and tablets.
  column: {
    width: '100%',
    maxWidth: layout.maxContentWidth,
    alignSelf: 'center',
  },
  pageContent: {
    width: '100%',
    maxWidth: layout.maxContentWidth,
    alignSelf: 'center',
    paddingHorizontal: layout.masonryMargin,
    paddingTop: space.md,
  },
  loadingRow: {
    flexDirection: 'row',
    gap: layout.gutter,
  },
  loadingColumn: {
    flex: 1,
    gap: space.lg,
  },
  loadingLine: {
    ...type.microLabel,
    color: color.inkMuted,
    marginTop: space.xl,
  },
  empty: {
    paddingTop: space.huge,
    alignItems: 'center',
    gap: space.md,
  },
  emptyLine: {
    ...type.microLabel,
    color: color.inkMuted,
  },
  emptyHint: {
    ...type.secondary,
    color: color.inkMuted,
    textAlign: 'center',
    maxWidth: 280,
  },
  retryHit: { alignSelf: 'flex-start' },
  retry: {
    ...type.dataLine,
    color: color.ink,
    textDecorationLine: 'underline',
    marginTop: space.sm,
  },
});
