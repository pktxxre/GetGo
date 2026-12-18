import { useCallback, useEffect, useRef, useState } from 'react';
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
import { useSession } from '../lib/auth';
import { useFeedList } from '../lib/feedList';
import { PAGER_PAGE_WEB, useWebPageSettle } from '../lib/pager';
import { useReducedMotion } from '../hooks/useReducedMotion';
import { fetchMyHandle } from '../lib/profile';
import { useUserPosts } from '../hooks/useUserPosts';
import { useSavedQuests } from '../hooks/useSavedQuests';
import { useDelayedLoading } from '../hooks/useDelayedLoading';
import { Masonry, columnCountForWidth } from '../components/feed/Masonry';
import { ListContinuation, type ListContinuationState } from '../components/feed/ListContinuation';
import { TabRail } from '../components/feed/TabRail';
import { TilePlaceholder } from '../components/shell/Placeholder';
import { StateScreen } from '../components/shell/StateScreen';
import { BackLink } from '../components/shell/BackLink';
import { AuthSheet } from '../components/auth/AuthSheet';
import { SHELL_COPY, STATE_COPY } from '../components/shell/copy';

/**
 * Your own quests + saved log — the self-profile the feed had no door to. You reach anyone
 * else's page by tapping a byline, but there was never a "me" entry, so your own posts, your
 * saved collection, and (deliberately) the only route to `delete_account` were all unreachable.
 * The floating nav's "you" chip lands here.
 *
 * Two tabs, same mechanics as the front door — a shared `TabRail` over a swipeable pager, so
 * the two surfaces behave identically rather than merely looking alike. Both pages reuse the
 * feed's grid + state components: no new visual language. RLS means "quests" shows your private
 * posts too (you're the author) without an `is this me?` branch; "saved" is scoped by
 * `saves_own_read`. A signed-out cold deep link gets the auth sheet, then the grid fills in once
 * the session context updates.
 */
const TABS = ['quests', 'saved'] as const;
const SAVED_INDEX = TABS.indexOf('saved');

type ProfileRead = { uid: string; status: 'loading' | 'ready' | 'missing' | 'error'; handle: string | null };

const LOADING_ASPECTS = [0.72, 0.9, 0.8, 0.66, 0.84, 0.76];

export default function YouScreen() {
  const { session, initializing } = useSession();
  const uid = session?.user?.id;
  // An OTP session arrives BEFORE AuthSheet has fetched/claimed a first-time handle. Keep
  // that same sheet mounted until its completion callback, not just until uid exists.
  const [authenticating, setAuthenticating] = useState(false);
  const [handleRevision, setHandleRevision] = useState(0);
  useEffect(() => {
    if (!initializing && !uid) setAuthenticating(true);
  }, [initializing, uid]);
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const columns = columnCountForWidth(width);

  const [active, setActive] = useState(0);
  const pager = useRef<ScrollView>(null);
  const scrollX = useRef(new Animated.Value(0)).current;
  const pageFocused = useRef(true);
  const pagerPosition = useRef({ active, width });
  pagerPosition.current = { active, width };

  const quests = useUserPosts(uid);
  // Saved loads lazily — only once you actually reach the saved tab (mirrors nearby).
  const saved = useSavedQuests(uid, active === SAVED_INDEX);
  const firstFocus = useRef<{ uid: string | undefined } | null>(null);
  const savedLoaded = useRef(false);
  savedLoaded.current = saved.status !== 'idle';
  useFocusEffect(useCallback(() => {
    pageFocused.current = true;
    // Opaque stack pages hide this pager on web, which can reset its DOM scroll offset.
    // Restore the selected tab once visible; a background zero-offset event is not a swipe.
    const frame = requestAnimationFrame(() => {
      const position = pagerPosition.current;
      pager.current?.scrollTo({ x: position.active * position.width, animated: false });
      scrollX.setValue(position.active * position.width);
    });
    if (!firstFocus.current || firstFocus.current.uid !== uid) firstFocus.current = { uid };
    else if (uid) {
      void quests.refresh();
      if (savedLoaded.current) void saved.refresh();
    }
    return () => { pageFocused.current = false; cancelAnimationFrame(frame); };
  }, [uid, quests.refresh, saved.refresh, scrollX]));

  // Title with your handle. Prefer a direct lookup (covers the empty-log case), fall back to a
  // fetched post's author. The read is keyed to its account: a restored session can belong to
  // someone who verified a code but left before claiming a handle, so a readable NULL is a
  // resumable onboarding state and a failed read is an explicit retry — never silently blank.
  const [profile, setProfile] = useState<ProfileRead | null>(null);
  useEffect(() => {
    if (!uid) return;
    let live = true;
    setProfile({ uid, status: 'loading', handle: null });
    fetchMyHandle(uid)
      .then((h) => live && setProfile({ uid, status: h ? 'ready' : 'missing', handle: h }))
      .catch(() => live && setProfile({ uid, status: 'error', handle: null }));
    return () => {
      live = false;
    };
  }, [uid, handleRevision]);
  const ownProfile = profile?.uid === uid ? profile : null;
  const handle = ownProfile?.handle ?? null;
  const retryProfile = () => {
    if (ownProfile?.status === 'error') setHandleRevision((revision) => revision + 1);
  };
  // Resuming onboarding is an explicit choice, scoped to the account that made it.
  const [resumingUid, setResumingUid] = useState<string | null>(null);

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

  // Publish the visible tab's items so the quest sheet carousels through your log, not the feed.
  const { publish } = useFeedList();
  const visibleItems = active === SAVED_INDEX ? saved.items : quests.items;
  useEffect(() => {
    publish(visibleItems);
  }, [visibleItems, publish]);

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

  const onPageSettled = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (!pageFocused.current) return;
    const index = Math.round(e.nativeEvent.contentOffset.x / width);
    if (index !== active) setActive(index);
    endJump();
  };
  const settleOnWeb = useWebPageSettle(onPageSettled);

  // Restoring an existing session is not the start of a new sign-in flow.
  if (initializing) return null;
  if (!uid || authenticating) {
    return <AuthSheet title="open your log" onClose={() => router.replace('/')} onAuthed={() => {
      setAuthenticating(false);
      // The uid-triggered lookup may have read NULL before claimHandle committed. Refetch
      // after onboarding, invalidating that older request so it cannot overwrite the name.
      setHandleRevision((revision) => revision + 1);
    }} />;
  }

  if (resumingUid && resumingUid === uid) {
    return <AuthSheet title="open your log" resumeUid={uid} onClose={() => setResumingUid(null)} onAuthed={() => {
      setResumingUid(null);
      setHandleRevision((revision) => revision + 1);
    }} />;
  }

  // Only the quests tab can hard-fail the whole screen; a saved failure is handled on its page.
  if (quests.status === 'error') return <StateScreen kind="failed" onPrimary={quests.reload} />;

  const title = handle ?? quests.items[0]?.handle ?? null;

  return (
    <View style={[styles.root, { paddingTop: insets.top + space.sm }]}>
      <View style={styles.header}>
        <View style={styles.topRow}>
          <BackLink />
          <Pressable
            onPress={() => router.push('/settings')}
            hitSlop={12}
            accessibilityRole="button"
            accessibilityLabel="settings"
          >
            <Text style={styles.settingsLink}>settings</Text>
          </Pressable>
        </View>

        <Text style={styles.title}>{title ? `@${title}` : 'your quests'}</Text>
        {!title && ownProfile?.status === 'missing' ? (
          <View style={styles.profileNote} accessibilityLiveRegion="polite">
            <Text style={styles.profileHint}>you haven’t picked a handle yet — your quests need a byline.</Text>
            <Pressable onPress={() => setResumingUid(uid)} hitSlop={16} accessibilityRole="button" style={styles.retryHit}>
              <Text style={styles.profileAction}>pick your handle</Text>
            </Pressable>
          </View>
        ) : null}
        {!title && ownProfile?.status === 'error' ? (
          <View style={styles.profileNote} accessibilityLiveRegion="polite">
            <Text style={styles.profileHint} accessibilityRole="alert">couldn’t load your profile.</Text>
            <Pressable onPress={retryProfile} hitSlop={16} accessibilityRole="button" accessibilityLabel="retry profile" style={styles.retryHit}>
              <Text style={styles.profileAction}>retry profile</Text>
            </Pressable>
          </View>
        ) : null}
      </View>

      <TabRail tabs={TABS} activeIndex={active} onSelect={goToPage} scrollX={scrollX} pageWidth={width} />

      <Animated.ScrollView
        ref={pager as never}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        onScroll={Animated.event([{ nativeEvent: { contentOffset: { x: scrollX } } }], {
          useNativeDriver: true,
          listener: settleOnWeb,
        })}
        scrollEventThrottle={16}
        onMomentumScrollEnd={onPageSettled}
        style={styles.pager}
      >
        {TABS.map((tab, i) => {
          const isSaved = i === SAVED_INDEX;
          return (
            <View key={tab} style={[{ width }, PAGER_PAGE_WEB]}>
              {!shouldMount(i) ? null : (
                <LogPage
                  columns={columns}
                  bottomInset={insets.bottom}
                  items={isSaved ? saved.items : quests.items}
                  status={isSaved ? saved.status : quests.status}
                  reload={isSaved ? saved.reload : quests.reload}
                  isSaved={isSaved}
                  paging={i === active ? (isSaved ? saved : quests) : undefined}
                  manageSaved={isSaved && i === active}
                />
              )}
            </View>
          );
        })}
      </Animated.ScrollView>
    </View>
  );
}

/** One swipeable page of the log: your posted quests, or your saved collection. */
function LogPage({
  items,
  status,
  reload,
  columns,
  isSaved,
  bottomInset,
  paging,
  manageSaved,
}: {
  items: ReturnType<typeof useUserPosts>['items'];
  status: string;
  reload: () => void;
  columns: number;
  isSaved: boolean;
  bottomInset: number;
  paging?: ListContinuationState;
  manageSaved?: boolean;
}) {
  // 'idle' is saved's pre-fetch tick; treat it as loading so there's no empty flash.
  const showLoading = useDelayedLoading(status === 'loading' || (isSaved && status === 'idle'));
  const emptyLine = isSaved ? SHELL_COPY.emptySaved : SHELL_COPY.emptySelf;
  const emptyBody = isSaved ? SHELL_COPY.emptySavedBody : SHELL_COPY.emptySelfBody;

  return (
    <ScrollView
      role="tabpanel"
      accessibilityLabel={isSaved ? 'saved quests' : 'posted quests'}
      style={styles.page}
      contentContainerStyle={[styles.pageContent, { paddingBottom: bottomInset + space.xxl }]}
      showsVerticalScrollIndicator={false}
    >
      {/* Keep the neighbouring cached grid in place while swiping; only the selected tab
          exposes the action, but its space does not appear/disappear under the photos. */}
      {isSaved ? <View style={styles.manageSpace}>{manageSaved ? <Pressable onPress={() => router.push('/saved')} accessibilityRole="button" style={styles.manageTarget}>
        <Text style={styles.settingsLink}>manage saved quests</Text>
      </Pressable> : null}</View> : null}
      {status === 'ready' && items.length > 0 ? <Masonry items={items} columns={columns} /> : null}
      {status === 'ready' ? <ListContinuation paging={paging} /> : null}

      {status === 'ready' && items.length === 0 ? (
        <View style={styles.empty} accessibilityLiveRegion="polite">
          <Text style={styles.emptyLine}>{emptyLine.toUpperCase()}</Text>
          <Text style={styles.emptyHint}>{emptyBody}</Text>
        </View>
      ) : null}

      {/* A failed *saved* fetch is handled inline, not as a full-screen takeover: the quests
          tab beside it may have loaded perfectly well, and blanking the screen would take it
          away too. (The quests tab's own failure still owns the whole screen — it is the
          page you arrived for.) */}
      {status === 'error' ? (
        <View style={styles.empty} accessibilityLiveRegion="polite">
          <Text style={styles.emptyLine}>{STATE_COPY.failed.stamp.toUpperCase()}</Text>
          <Text style={styles.emptyHint}>{STATE_COPY.failed.body}</Text>
          {/* 12pt line + 16pt slop each side = the 44pt floor (DESIGN.md → Accessibility). */}
          <Pressable onPress={reload} hitSlop={16} accessibilityRole="button" style={styles.retryHit}>
            <Text style={styles.retry}>{SHELL_COPY.retry}</Text>
          </Pressable>
        </View>
      ) : null}

      {showLoading ? (
        <View accessibilityLiveRegion="polite">
          <View style={styles.loadingRow}>
            {Array.from({ length: columns }).map((_, c) => (
              <View key={c} style={styles.loadingColumn}>
                {LOADING_ASPECTS.filter((_, i) => i % columns === c).map((aspect, i) => (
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
  root: { flex: 1, backgroundColor: color.ground },
  header: { paddingHorizontal: layout.masonryMargin },
  page: { flex: 1 },
  pageContent: {
    paddingHorizontal: layout.masonryMargin,
    paddingTop: space.md,
  },
  pager: { flex: 1 },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  settingsLink: { ...type.dataLine, color: color.ink },
  title: { ...type.detailTitle, color: color.ink, marginTop: space.md, marginBottom: space.lg },
  loadingRow: { flexDirection: 'row', gap: layout.gutter },
  loadingColumn: { flex: 1, gap: layout.gutter + space.xs },
  loadingLine: { ...type.microLabel, color: color.inkMuted, marginTop: space.xl },
  empty: { paddingTop: space.huge, alignItems: 'center', gap: space.md },
  emptyLine: { ...type.microLabel, color: color.inkMuted },
  emptyHint: { ...type.secondary, color: color.inkMuted, textAlign: 'center', maxWidth: 280 },
  retryHit: { alignSelf: 'flex-start' },
  profileNote: { marginTop: -space.sm, marginBottom: space.lg, gap: space.xs },
  profileHint: { ...type.secondary, color: color.inkMuted },
  profileAction: { ...type.secondary, color: color.ink, textDecorationLine: 'underline' },
  manageTarget: { minHeight: 44, alignSelf: 'flex-start', justifyContent: 'center', marginBottom: space.sm },
  manageSpace: { minHeight: 44 + space.sm },
  retry: { ...type.dataLine, color: color.ink, textDecorationLine: 'underline', marginTop: space.sm },
});
