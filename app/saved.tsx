import { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useSession } from '../lib/auth';
import { removeSavedBookmark, type SavedBookmark } from '../lib/bookmarks';
import { publishSaveChange } from '../lib/saveChanges';
import { useSavedBookmarks } from '../hooks/useSavedBookmarks';
import { useDelayedLoading } from '../hooks/useDelayedLoading';
import { BackLink } from '../components/shell/BackLink';
import { SHELL_COPY } from '../components/shell/copy';
import { color, layout, space, type } from '../theme/tokens';

export default function SavedBookmarksScreen() {
  const { session, initializing } = useSession();
  const owner = session?.user.id;
  useEffect(() => { if (!initializing && !owner) router.replace('/'); }, [initializing, owner]);
  if (initializing || !owner) return null;
  return <SavedBookmarks key={owner} owner={owner} />;
}

function SavedBookmarks({ owner }: { owner: string }) {
  const insets = useSafeAreaInsets();
  const list = useSavedBookmarks(owner);
  const showLoading = useDelayedLoading(list.status === 'loading');
  return <ScrollView role="region" accessibilityLabel="saved bookmark manager" style={styles.page} contentContainerStyle={[styles.content, { paddingTop: insets.top + space.sm, paddingBottom: insets.bottom + space.huge }]}>
    <BackLink fallback="/you" />
    <Text style={styles.title}>manage saved quests</Text>
    <Text style={styles.body}>all your bookmarks, including quests with no post to open. removing one won’t remove anyone’s post.</Text>
    {showLoading ? <Text style={styles.note} accessibilityLiveRegion="polite">{SHELL_COPY.loading}</Text> : null}
    {list.status === 'error' ? <View style={styles.message} accessibilityLiveRegion="polite">
      <Text style={styles.error} accessibilityRole="alert">couldn’t load your saved quests — try again.</Text>
      <Pressable onPress={() => { void list.reload(); }} accessibilityRole="button" style={styles.target}><Text style={styles.action}>try again</Text></Pressable>
    </View> : null}
    {list.status === 'ready' ? <View accessibilityLiveRegion="polite">
      {list.bookmarks.length === 0 && !list.next ? <View style={styles.message}>
        <Text style={styles.note}>NOTHING SAVED</Text>
        <Text style={styles.body}>quests you save will appear here.</Text>
      </View> : null}
      {list.bookmarks.map((bookmark) => <BookmarkRow key={bookmark.id} owner={owner} bookmark={bookmark} onRemoved={list.removed} />)}
      {list.next ? <View style={styles.message}>
        {list.moreError ? <Text style={styles.error} accessibilityRole="alert">couldn’t load more saved quests — try again.</Text> : null}
        <Pressable onPress={() => { void list.loadMore(); }} disabled={list.loadingMore} accessibilityRole="button" accessibilityLabel="load more saved bookmarks" style={styles.target}>
          <Text style={styles.action}>{list.loadingMore ? 'loading more…' : list.moreError ? 'try again' : 'load more'}</Text>
        </Pressable>
      </View> : null}
    </View> : null}
  </ScrollView>;
}

function BookmarkRow({ owner, bookmark, onRemoved }: { owner: string; bookmark: SavedBookmark; onRemoved: (id: string, savedAgain?: boolean) => void }) {
  const title = bookmark.title || 'saved quest';
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const alive = useRef(true);
  const flight = useRef(false);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const remove = async () => {
    if (!alive.current || flight.current) return;
    flight.current = true; setPending(true); setBusy(true); setError(false);
    try {
      const savedAt = await removeSavedBookmark(owner, bookmark);
      if (!alive.current) return;
      publishSaveChange(savedAt
        ? { userId: owner, templateId: bookmark.templateId, saved: true, savedAt }
        : { userId: owner, templateId: bookmark.templateId, saved: false });
      onRemoved(bookmark.id, savedAt !== null);
    } catch { if (alive.current) setError(true); }
    finally { flight.current = false; if (alive.current) setBusy(false); }
  };
  const date = new Date(bookmark.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  return <View role="group" accessibilityLabel={`saved bookmark: ${title}`} style={styles.row}>
    <Text style={styles.name}>{title}</Text>
    <Text style={styles.note}>{`SAVED · ${date.toUpperCase()}`}</Text>
    {confirming ? <View style={styles.message}>
      <Text style={styles.body}>remove this bookmark? this won’t remove any posts or completions.</Text>
      {error ? <Text style={styles.error} accessibilityRole="alert">couldn’t confirm removal — try again.</Text> : null}
      <Pressable onPress={() => { void remove(); }} disabled={busy} accessibilityRole="button" accessibilityLabel={`remove ${title} from saved`} style={styles.target}>
        <Text style={styles.action}>{busy ? 'removing…' : 'remove it'}</Text>
      </Pressable>
      {!pending ? <Pressable onPress={() => setConfirming(false)} accessibilityRole="button" style={styles.target}><Text style={styles.cancel}>keep it</Text></Pressable> : null}
    </View> : <Pressable onPress={() => setConfirming(true)} accessibilityRole="button" accessibilityLabel={`remove ${title} from saved`} style={styles.target}><Text style={styles.action}>remove from saved</Text></Pressable>}
  </View>;
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: color.ground },
  content: { paddingHorizontal: layout.pageMargin, gap: space.xl },
  title: { ...type.detailTitle, color: color.ink, marginTop: space.md },
  body: { ...type.secondary, color: color.inkMuted, maxWidth: 440 },
  note: { ...type.microLabel, color: color.inkMuted },
  name: { ...type.listTitle, color: color.ink },
  row: { paddingVertical: space.lg, borderTopWidth: 1, borderColor: color.rule, gap: space.sm },
  message: { gap: space.sm },
  target: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' },
  action: { ...type.body, color: color.ink, textDecorationLine: 'underline' },
  cancel: { ...type.secondary, color: color.inkMuted, textDecorationLine: 'underline' },
  error: { ...type.secondary, color: color.error },
});
