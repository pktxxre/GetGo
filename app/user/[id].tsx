import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, View, ScrollView, StyleSheet, Text, useWindowDimensions } from 'react-native';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { color, layout, space, type } from '../../theme/tokens';
import { useSession } from '../../lib/auth';
import { blockUser, unblockUser, fetchIsBlocked } from '../../lib/blocks';
import { useUserPosts } from '../../hooks/useUserPosts';
import { useFeedList } from '../../lib/feedList';
import { useDelayedLoading } from '../../hooks/useDelayedLoading';
import { Masonry, columnCountForWidth } from '../../components/feed/Masonry';
import { ListContinuation } from '../../components/feed/ListContinuation';
import { TilePlaceholder } from '../../components/shell/Placeholder';
import { StateScreen } from '../../components/shell/StateScreen';
import { BackLink } from '../../components/shell/BackLink';
import { SHELL_COPY } from '../../components/shell/copy';

/**
 * A user's quests — the completed sidequests one person has posted, newest first. Reached by
 * tapping a byline (their own or anyone's); the feed's RLS decides visibility, so your own
 * page shows your private posts and a stranger's shows only their public ones (lib/feed
 * fetchUserPosts). Built entirely from the feed's existing masonry + state components — no new
 * visual language — so it reads as the same product, just scoped to one author.
 */
const LOADING_ASPECTS = [0.72, 0.9, 0.8, 0.66, 0.84, 0.76];

export default function UserQuests() {
  const params = useLocalSearchParams<{ id: string; handle?: string }>();
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const columns = columnCountForWidth(width);

  const { session, initializing } = useSession();
  const posts = useUserPosts(params.id);
  const { items, status, reload, refresh } = posts;

  const { publish } = useFeedList();
  const showLoading = useDelayedLoading(status === 'loading');

  // Block state (Guideline 1.2). Blocking is offered only to a signed-in visitor looking at
  // someone else's profile — never your own, never signed-out (RLS would reject it anyway).
  const me = session?.user?.id ?? null;
  const canBlock = !initializing && me != null && me !== params.id;
  const scope = JSON.stringify([initializing ? 'restoring' : me, params.id]);
  const currentScope = useRef(scope);
  currentScope.current = scope;
  const alive = useRef(true);
  const version = useRef(0);
  const flight = useRef<{ scope: string } | null>(null);
  const [blockScope, setBlockScope] = useState(scope);
  const [storedBlocked, setBlocked] = useState(false);
  const [storedConfirming, setConfirming] = useState(false);
  const [storedBusy, setBusy] = useState(false);
  const [storedError, setBlockError] = useState<string | null>(null);
  const [storedKnown, setKnown] = useState(false);
  const [storedChecking, setChecking] = useState(false);
  const [storedReadError, setReadError] = useState(false);
  const blocked = blockScope === scope && storedBlocked;
  const confirming = blockScope === scope && storedConfirming;
  const busy = blockScope === scope && storedBusy;
  const blockError = blockScope === scope ? storedError : null;
  const known = blockScope === scope && storedKnown;
  const checking = blockScope === scope && storedChecking;
  const readError = blockScope === scope && storedReadError;
  useEffect(() => { alive.current = true; return () => { alive.current = false; version.current++; }; }, []);

  // Reads and writes share a revision: a late preference lookup cannot undo an explicit
  // block/unblock. Do not start a focus read while a mutation still owns the outcome.
  const readBlock = useCallback(async () => {
    if (!canBlock || !me || !alive.current || currentScope.current !== scope || flight.current?.scope === scope) return;
    const request = ++version.current;
    const current = () => alive.current && currentScope.current === scope && version.current === request;
    setChecking(true);
    setReadError(false);
    try {
      const next = await fetchIsBlocked(me, params.id);
      if (!current()) return;
      setBlocked(next);
      setKnown(true);
      setBlockError(null);
      if (next) setConfirming(false);
    } catch {
      if (current()) setReadError(true); // Keep the last confirmed state, not an assumed false.
    } finally {
      if (current()) setChecking(false);
    }
  }, [canBlock, me, params.id, scope]);

  useEffect(() => {
    flight.current = null;
    setBlockScope(scope);
    setBlocked(false);
    setConfirming(false);
    setBusy(false);
    setBlockError(null);
    setKnown(false);
    setChecking(false);
    setReadError(false);
    void readBlock();
    return () => { version.current++; };
  }, [scope, readBlock]);

  const firstFocus = useRef<string | null>(null);
  const focused = useRef(false);
  const latestList = useRef({ items, blocked, publish });
  latestList.current = { items, blocked, publish };
  useFocusEffect(useCallback(() => {
    focused.current = true;
    const list = latestList.current;
    list.publish(list.blocked ? [] : list.items);
    // Both initial reads already ran. Reset this skip for a different viewer or author;
    // same-viewer returns quietly revalidate the whole previously opened page window.
    if (firstFocus.current !== scope) firstFocus.current = scope;
    else { void refresh(); void readBlock(); }
    return () => { focused.current = false; };
  }, [scope, refresh, readBlock, publish]));

  const retryProfile = () => { void reload(); void readBlock(); };

  useEffect(() => {
    // A read may finish after navigating elsewhere. It can update this viewer's cached
    // profile, but cannot replace the foreground feed's ordering for the next quest sheet.
    if (focused.current) publish(blocked ? [] : items);
  }, [items, blocked, publish]);

  // A retry takes the whole surface — the one move that can work on a failed load.
  if (status === 'error' && !blocked) return <StateScreen kind="failed" onPrimary={retryProfile} />;

  const handle = params.handle ?? items[0]?.handle ?? null;
  const named = handle ? `@${handle}` : 'them';

  const changeBlock = async (next: boolean) => {
    if (!canBlock || !me || !known || !alive.current || currentScope.current !== scope || flight.current?.scope === scope) return;
    const operation = { scope };
    flight.current = operation;
    const request = ++version.current;
    const current = () => alive.current && currentScope.current === scope && version.current === request;
    setBlockScope(scope);
    setBlockError(null);
    setReadError(false);
    setChecking(false);
    setBusy(true);
    try {
      if (next) await blockUser(me, params.id);
      else await unblockUser(me, params.id);
      if (!current()) return;
      setBlocked(next);
      setKnown(true);
      setConfirming(false);
      void reload();
    } catch {
      if (current()) setBlockError(next ? 'couldn’t block — give it another go.' : 'couldn’t unblock — give it another go.');
    } finally {
      if (flight.current === operation) flight.current = null;
      if (current()) setBusy(false);
    }
  };

  return (
    <ScrollView
      role="region"
      accessibilityLabel="author quests"
      style={styles.page}
      contentContainerStyle={[
        styles.pageContent,
        { paddingTop: insets.top + space.sm, paddingBottom: insets.bottom + space.xxl },
      ]}
      showsVerticalScrollIndicator={false}
    >
      <BackLink />
      <Text style={styles.title}>{handle ? `@${handle}` : 'quests'}</Text>

      {/* Block / unblock (Guideline 1.2). Understated ink — never red (DESIGN colour rule). */}
      {canBlock ? (
        <View style={styles.blockRow} accessibilityLiveRegion="polite">
          {known && blocked ? (
            <View style={styles.blockedState}>
              <Text style={styles.blockedNote}>you blocked {named} — their quests are hidden from you.</Text>
              <Pressable onPress={() => { void changeBlock(false); }} disabled={busy} accessibilityRole="button" style={styles.blockTarget}>
                <Text style={styles.blockAction}>{busy ? 'unblocking…' : 'unblock'}</Text>
              </Pressable>
              <Pressable onPress={() => router.push('/blocked')} disabled={busy} accessibilityRole="button" style={styles.blockTarget}>
                <Text style={styles.blockLink}>manage blocked accounts</Text>
              </Pressable>
            </View>
          ) : known && confirming ? (
            <View style={styles.confirm}>
              <Text style={styles.confirmBody}>stop seeing {named}’s quests? you can unblock any time.</Text>
              <Pressable onPress={() => { void changeBlock(true); }} disabled={busy} accessibilityRole="button" accessibilityLabel={`block ${named}`} style={styles.blockTarget}>
                <Text style={styles.blockAction}>{busy ? 'blocking…' : 'block them'}</Text>
              </Pressable>
              <Pressable onPress={() => setConfirming(false)} disabled={busy} accessibilityRole="button" style={styles.blockTarget}>
                <Text style={styles.blockCancel}>never mind</Text>
              </Pressable>
            </View>
          ) : known ? (
            <Pressable onPress={() => setConfirming(true)} accessibilityRole="button" style={styles.blockTarget}>
              <Text style={styles.blockLink}>block {named}</Text>
            </Pressable>
          ) : null}
          {checking && !known ? <View style={styles.blockTarget}><Text style={styles.blockedNote}>checking block preference…</Text></View> : null}
          {readError ? (
            <View>
              <Text style={styles.blockErrorText} accessibilityRole="alert">couldn’t check your block preference — try again.</Text>
              <Pressable onPress={() => { void readBlock(); void refresh(); }} accessibilityRole="button" accessibilityLabel="retry block preference" style={styles.blockTarget}>
                <Text style={styles.blockLink}>try again</Text>
              </Pressable>
            </View>
          ) : null}
          {blockError ? <Text style={styles.blockErrorText}>{blockError}</Text> : null}
        </View>
      ) : null}

      {/* When you've blocked someone, their grid is deliberately not shown (nor its "no quests
          yet" empty copy, which would misread as "they have none"). The status above is the page. */}
      {!blocked ? (
        <>
          {status === 'ready' && items.length > 0 ? <Masonry items={items} columns={columns} /> : null}
          {status === 'ready' ? <ListContinuation paging={posts} /> : null}

          {status === 'ready' && items.length === 0 && (!canBlock || (known && !checking && !readError)) ? (
            <View style={styles.empty} accessibilityLiveRegion="polite">
              <Text style={styles.emptyLine}>{SHELL_COPY.emptyUser.toUpperCase()}</Text>
              <Text style={styles.emptyHint}>{SHELL_COPY.emptyUserBody}</Text>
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
        </>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: color.ground },
  pageContent: {
    paddingHorizontal: layout.masonryMargin,
  },
  title: { ...type.detailTitle, color: color.ink, marginTop: space.md, marginBottom: space.lg },
  blockRow: { marginBottom: space.xxl, gap: space.sm },
  blockTarget: { minHeight: 44, alignSelf: 'flex-start', justifyContent: 'center' },
  blockedState: { gap: space.sm },
  blockedNote: { ...type.secondary, color: color.inkMuted },
  confirm: { gap: space.sm },
  confirmBody: { ...type.secondary, color: color.inkMuted },
  blockLink: { ...type.secondary, color: color.inkMuted, textDecorationLine: 'underline' },
  blockAction: { ...type.body, color: color.ink },
  blockCancel: { ...type.secondary, color: color.inkMuted },
  blockErrorText: { ...type.secondary, color: color.error },
  loadingRow: { flexDirection: 'row', gap: layout.gutter },
  loadingColumn: { flex: 1, gap: layout.gutter + space.xs }, // match Masonry's column rhythm
  loadingLine: { ...type.microLabel, color: color.inkMuted, marginTop: space.xl },
  empty: { paddingTop: space.huge, alignItems: 'center', gap: space.md },
  emptyLine: { ...type.microLabel, color: color.inkMuted },
  emptyHint: { ...type.secondary, color: color.inkMuted, textAlign: 'center', maxWidth: 280 },
});
