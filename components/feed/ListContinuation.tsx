import { Pressable, StyleSheet, Text, View } from 'react-native';
import { color, space, type } from '../../theme/tokens';

export type ListContinuationState = {
  hasMore: boolean; loadingMore: boolean; moreError: boolean; refreshing: boolean;
  loadMore: () => Promise<void>;
};

/** An explicit, retryable continuation. It never replaces the already-loaded photographs. */
export function ListContinuation({ paging }: { paging?: ListContinuationState }) {
  if (!paging?.hasMore) return null;
  const busy = paging.loadingMore || paging.refreshing;
  return <View style={styles.wrap} accessibilityLiveRegion="polite">
    {paging.moreError ? <Text style={styles.error} accessibilityRole="alert">couldn’t load more quests — try again.</Text> : null}
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="load more quests"
      disabled={busy}
      onPress={() => { void paging.loadMore(); }}
      style={styles.target}
    >
      <Text style={[styles.label, busy && styles.muted]}>{paging.loadingMore ? 'loading more…' : paging.moreError ? 'try again' : 'load more'}</Text>
    </Pressable>
  </View>;
}

const styles = StyleSheet.create({
  wrap: { marginTop: space.xl, gap: space.sm },
  target: { minHeight: 44, alignSelf: 'flex-start', justifyContent: 'center' },
  label: { ...type.body, color: color.ink, textDecorationLine: 'underline' },
  muted: { color: color.inkMuted },
  error: { ...type.secondary, color: color.error },
});
