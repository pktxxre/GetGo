import { useEffect, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  Image,
  PanResponder,
  ScrollView,
  NativeScrollEvent,
  NativeSyntheticEvent,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { color, layout, motion, space, type } from '../../theme/tokens';
import { useFeedList } from '../../lib/feedList';
import { PAGER_PAGE_WEB, useWebPageSettle } from '../../lib/pager';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { QuestPage, type HeroRect } from '../../components/quest/QuestPage';
import type { FeedItem } from '../../lib/feed';

/**
 * The quest sheet — a horizontal carousel of quests, opened with a zoom from the tile you
 * tapped. Both behaviours were specified from a Pinterest screen recording.
 *
 * **The carousel.** Swiping sideways moves to the next quest in the ordering you opened from,
 * which the grid publishes through `useFeedList`. A cold deep link has no ordering and is
 * simply a carousel of one — correct, not a degraded case.
 *
 * **The zoom.** The tapped tile hands over its on-screen rect in the route params. The sheet
 * paints an overlay copy of the photograph at that rect and flies it to where the hero lands,
 * ~220ms on DESIGN.md's list→detail curve, while the page behind it fades up. The in-flow hero
 * is held at `opacity: 0` (never `display: none`) for the duration so the handover is a swap of
 * two identically-placed images rather than a reflow. Without an origin rect — a deep link, or
 * a tile that failed to measure — the whole thing degrades to a plain fade, which is why the
 * overlay is never load-bearing for *showing* the quest.
 */
export default function QuestSheet() {
  const params = useLocalSearchParams<{
    id: string;
    ox?: string;
    oy?: string;
    ow?: string;
    oh?: string;
  }>();
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const { items: feedItems, viewerKey } = useFeedList();

  // The opening origin, measured by the tile at press time. Read once: these params never
  // change, and re-reading them after a swipe would re-arm the zoom on the wrong photograph.
  const origin = useRef(
    params.ox != null && params.oy != null && params.ow != null && params.oh != null
      ? {
          x: Number(params.ox),
          y: Number(params.oy),
          width: Number(params.ow),
          height: Number(params.oh),
        }
      : null,
  ).current;

  // The carousel's pages. If the tapped id isn't in the published list (deep link, or a list
  // that has since changed), fall back to a single synthetic page so the sheet still works.
  //
  // Frozen at open. The list is shared context, and other screens keep publishing into it while
  // the sheet is up: the feed underneath finishing its load after a cold deep link, or an
  // author's profile pushed from the byline. Following those live would swap the quest on screen
  // for whatever sits at the same index in the new list.
  const [snapshot, setSnapshot] = useState(() => {
    const items = feedItems.some((i) => i.id === params.id) ? feedItems : [bareItem(params.id)];
    return { viewerKey, items, initialIndex: Math.max(0, items.findIndex((i) => i.id === params.id)) };
  });

  // Where the carousel starts. Captured once — the pager's own scrolling must not re-seed it.
  const [active, setActive] = useState(snapshot.initialIndex);
  const viewerChanged = snapshot.viewerKey !== viewerKey;
  // Keep the active route/QuestPage mounted (including an in-progress AuthSheet), but never
  // carry another viewer's frozen ordering, captions or photo previews across identity changes.
  const items = viewerChanged ? [bareItem(snapshot.items[active]?.id ?? params.id)] : snapshot.items;
  const initialIndex = viewerChanged ? 0 : snapshot.initialIndex;
  const visibleActive = viewerChanged ? 0 : Math.min(active, items.length - 1);

  // Neighbours stay mounted and retain their vertical scroll. Remember each mounted page's
  // top state so swiping back to a scrolled article can't accidentally enable dismissal.
  const atTop = useRef(true);
  const pageAtTop = useRef(new Map<number, boolean>());
  const pagerRef = useRef<ScrollView>(null);
  const laidOut = useRef(false);

  const onPageSettled = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const index = Math.max(0, Math.min(items.length - 1, Math.round(e.nativeEvent.contentOffset.x / width)));
    if (index === visibleActive) return;
    setActive(index);
    atTop.current = pageAtTop.current.get(index) ?? true;
    // Outside this window QuestPage unmounts. Its next mount starts at the top again.
    for (const page of pageAtTop.current.keys()) {
      if (Math.abs(page - index) > 1) pageAtTop.current.delete(page);
    }
  };
  const settleOnWeb = useWebPageSettle(onPageSettled);

  // ── the zoom ──────────────────────────────────────────────────────────────────────────
  const progress = useRef(new Animated.Value(0)).current;
  const [target, setTarget] = useState<HeroRect | null>(null);
  const [flying, setFlying] = useState(!!origin);
  const started = useRef(false);
  // DESIGN.md → Accessibility: reduce motion is honoured for the shared-element transition.
  // Read through a ref because the OS answer arrives async and the gesture handlers below are
  // created once.
  const reduced = useReducedMotion();
  const reducedRef = useRef(reduced);
  reducedRef.current = reduced;

  const onHeroRect = (rect: HeroRect) => {
    if (viewerChanged || started.current || !origin) return;
    started.current = true;
    if (reducedRef.current) {
      // No flight: land on the end state. The quest is on screen at once, nothing moves.
      progress.setValue(1);
      setFlying(false);
      return;
    }
    setTarget(rect);
    Animated.timing(progress, {
      toValue: 1,
      duration: motion.page * 0.7, // ~224ms — the reference's zoom is faster than a page push
      easing: Easing.bezier(...motion.easing),
      useNativeDriver: true,
    }).start(() => setFlying(false));
  };

  // No origin rect means nothing to fly: show the page immediately.
  const contentOpacity = origin && !viewerChanged
    ? progress.interpolate({ inputRange: [0, 0.35, 1], outputRange: [0, 0, 1] })
    : 1;
  const backdropOpacity = origin && !viewerChanged
    ? progress.interpolate({ inputRange: [0, 0.6, 1], outputRange: [0, 1, 1] })
    : 1;

  const openItem = items[initialIndex];
  const openPhoto = openItem?.photo;
  useEffect(() => {
    if (!viewerChanged) return;
    setSnapshot({ viewerKey, items, initialIndex: 0 });
    setActive(0);
    pageAtTop.current.clear();
    atTop.current = true;
    started.current = true;
    progress.stopAnimation();
    progress.setValue(1);
    setFlying(false);
    setTarget(null);
    pagerRef.current?.scrollTo({ x: 0, animated: false });
  }, [viewerChanged, viewerKey, items, progress]);

  // The overlay is rendered AT the target rect and transformed back to the origin at progress
  // 0, so the flight runs on transforms alone and can use the native driver. Animating
  // left/top/width/height instead would be a layout animation on the JS thread every frame.
  const overlayTransform = (() => {
    if (!origin || !target) return null;
    const scale = origin.width / target.width;
    const tx = origin.x + origin.width / 2 - (target.x + target.width / 2);
    const ty = origin.y + origin.height / 2 - (target.y + target.height / 2);
    return [
      { translateX: progress.interpolate({ inputRange: [0, 1], outputRange: [tx, 0] }) },
      { translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [ty, 0] }) },
      { scale: progress.interpolate({ inputRange: [0, 1], outputRange: [scale, 1] }) },
    ];
  })();

  // ── drag down to close ────────────────────────────────────────────────────────────────
  // `transparentModal` is what lets the feed show through during the zoom, but it gives up the
  // native sheet's dismiss gesture, so the drag is rebuilt here.
  //
  // Three gestures share this surface: the pager scrolls sideways, each page scrolls down, and
  // this one closes the sheet. The guards are what keep them apart — the drag only claims the
  // responder when the page is already at its top, the finger is moving *down*, and the motion
  // is clearly vertical rather than a sloppy horizontal swipe.
  const dragY = useRef(new Animated.Value(0)).current;
  const closing = useRef(false);

  const pan = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_, g) =>
        atTop.current && !closing.current && g.dy > 8 && Math.abs(g.dy) > Math.abs(g.dx) * 1.5,
      onPanResponderMove: (_, g) => {
        if (g.dy > 0) dragY.setValue(g.dy);
      },
      onPanResponderRelease: (_, g) => {
        // Distance OR speed closes it: a short, fast flick is the same intent as a long pull.
        const shouldClose = g.dy > 140 || g.vy > 0.8;
        if (shouldClose) {
          closing.current = true;
          const close = () => (router.canGoBack() ? router.back() : router.replace('/'));
          if (reducedRef.current) {
            close();
            return;
          }
          Animated.timing(dragY, {
            toValue: 900,
            duration: motion.micro,
            easing: Easing.out(Easing.quad),
            useNativeDriver: true,
          }).start(close);
        } else {
          if (reducedRef.current) {
            dragY.setValue(0);
            return;
          }
          Animated.timing(dragY, {
            toValue: 0,
            duration: motion.micro,
            easing: Easing.out(Easing.quad),
            useNativeDriver: true,
          }).start();
        }
      },
      onPanResponderTerminationRequest: () => false,
    }),
  ).current;

  // The sheet shrinks slightly and the backdrop thins as it is pulled away, so the feed
  // underneath comes back as you drag — the same read as the reference's dismissal.
  // Under reduce motion the sheet still follows the finger (direct manipulation, not animation)
  // but doesn't shrink.
  const dragScale = reduced
    ? 1
    : dragY.interpolate({
        inputRange: [0, 600],
        outputRange: [1, 0.86],
        extrapolate: 'clamp',
      });
  const dragFade = dragY.interpolate({
    inputRange: [0, 400],
    outputRange: [1, 0],
    extrapolate: 'clamp',
  });

  const back = (
    <Pressable
      onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}
      // transparentModal covers the status bar. Keep the whole hit area below it;
      // a center tap on the old 32pt position was intercepted by iOS's status bar.
      style={[styles.backChip, { top: Math.max(space.xxl, insets.top + space.md) }]}
      hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
      accessibilityRole="button"
      accessibilityLabel="go back"
    >
      <Text style={styles.backGlyph}>‹</Text>
    </Pressable>
  );

  return (
    <View style={styles.root}>
      {/* The sheet: backdrop + pages, moved and faded as one by the drag. The zoom's own fades
          are nested *inside* it, because two opacities on one view can't both be expressed —
          nesting multiplies them and keeps every layer on the native driver. */}
      <Animated.View
        {...pan.panHandlers}
        style={[
          styles.flex,
          { opacity: dragFade, transform: [{ translateY: dragY }, { scale: dragScale }] },
        ]}
      >
        <Animated.View
          style={[StyleSheet.absoluteFill, styles.backdrop, { opacity: backdropOpacity }]}
          pointerEvents="none"
        />

        <Animated.View style={[styles.flex, { opacity: contentOpacity }]}>
          <Animated.ScrollView
            horizontal
            pagingEnabled
            showsHorizontalScrollIndicator={false}
            // `contentOffset` positions the carousel on iOS; Android and react-native-web
            // ignore it, so the same offset is applied again on first layout. Both are needed:
            // the prop avoids a visible jump on iOS, the scrollTo is what works everywhere else.
            contentOffset={{ x: initialIndex * width, y: 0 }}
            ref={pagerRef as never}
            onLayout={() => {
              if (laidOut.current) return;
              laidOut.current = true;
              if (initialIndex > 0) pagerRef.current?.scrollTo({ x: initialIndex * width, animated: false });
            }}
            onMomentumScrollEnd={onPageSettled}
            onScroll={settleOnWeb}
            scrollEventThrottle={16}
            style={styles.flex}
          >
          {items.map((item, i) => (
            <View key={item.id} style={[{ width }, PAGER_PAGE_WEB]}>
              {/* Only the current page and its neighbours are mounted: each page runs its own
                  quest fetch, so holding the whole feed open would be one request per tile. */}
              {Math.abs(i - visibleActive) > 1 ? null : (
                <QuestPage
                  postId={item.id}
                  previewUri={item.photo?.uri ?? null}
                  previewAspect={item.photo?.aspectRatio ?? null}
                  heroHidden={!viewerChanged && flying && i === initialIndex}
                  onHeroRect={i === initialIndex ? onHeroRect : undefined}
                  topLeft={back}
                  onScrollY={(y) => {
                    pageAtTop.current.set(i, y <= 1);
                    if (i === visibleActive) atTop.current = y <= 1;
                  }}
                />
              )}
            </View>
          ))}
          </Animated.ScrollView>
        </Animated.View>
      </Animated.View>

      {/* The flying photograph. Bare <Image>, not <GradedImage>: it exists for ~220ms and is
          replaced by the real graded hero on landing, and running the grain/warm layers on a
          transforming view costs more than the difference is visible for. */}
      {!viewerChanged && flying && overlayTransform && target && openPhoto ? (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.overlay,
            { left: target.x, top: target.y, width: target.width, height: target.height },
            { transform: overlayTransform },
          ]}
        >
          <Image source={{ uri: openPhoto.uri }} style={styles.overlayImage} resizeMode="cover" />
        </Animated.View>
      ) : null}
    </View>
  );
}

function bareItem(id: string): FeedItem {
  return { id, caption: null, ordinal: null, neighbourhood: null, handle: null, photo: null };
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: 'transparent' },
  flex: { flex: 1 },
  // The radius is invisible at rest (the backdrop is full-bleed) and appears as the drag
  // scales the sheet down, so closing reads as a card being put back.
  backdrop: { backgroundColor: color.ground, borderRadius: layout.radiusSheet },
  overlay: {
    position: 'absolute',
    borderRadius: layout.radiusPhoto,
    overflow: 'hidden',
    backgroundColor: color.rule,
  },
  overlayImage: { width: '100%', height: '100%' },
  // A 40pt circular chip over the photo's top-left corner. Ink at 55% rather than a flat fill,
  // so the photograph still reads through it.
  backChip: {
    position: 'absolute',
    top: space.xxl,
    left: layout.masonryMargin + space.md,
    width: 40,
    height: 40,
    borderRadius: layout.radiusPill,
    backgroundColor: 'rgba(23, 21, 15, 0.55)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  backGlyph: {
    ...type.detailTitle,
    color: color.ground,
    lineHeight: 34,
    marginTop: -2,
    marginLeft: -2,
  },
});
