import { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useSession } from '../lib/auth';
import { unblockUser, type BlockedAccount } from '../lib/blocks';
import { useBlockedAccounts } from '../hooks/useBlockedAccounts';
import { useDelayedLoading } from '../hooks/useDelayedLoading';
import { BackLink } from '../components/shell/BackLink';
import { SHELL_COPY } from '../components/shell/copy';
import { color, layout, space, type } from '../theme/tokens';

export default function BlockedAccountsScreen() {
  const { session, initializing } = useSession();
  const owner = session?.user.id;
  useEffect(() => { if (!initializing && !owner) router.replace('/'); }, [initializing, owner]);
  if (initializing || !owner) return null;
  return <BlockedAccounts key={owner} owner={owner} />;
}

function BlockedAccounts({ owner }: { owner: string }) {
  const insets = useSafeAreaInsets();
  const list = useBlockedAccounts(owner);
  const showLoading = useDelayedLoading(list.status === 'loading');
  return (
    <ScrollView style={styles.page} contentContainerStyle={[styles.content, { paddingTop: insets.top + space.sm, paddingBottom: insets.bottom + space.huge }]}>
      <BackLink fallback="/settings" />
      <Text style={styles.title}>blocked accounts</Text>
      <Text style={styles.body}>quests from these accounts are hidden from you. you can unblock them here.</Text>
      {showLoading ? <Text style={styles.note} accessibilityLiveRegion="polite">{SHELL_COPY.loading}</Text> : null}
      {list.status === 'error' ? <View style={styles.message} accessibilityLiveRegion="polite">
        <Text style={styles.error} accessibilityRole="alert">couldn’t load your blocked accounts — try again.</Text>
        <Pressable onPress={() => { void list.reload(); }} accessibilityRole="button" style={styles.actionTarget}><Text style={styles.action}>try again</Text></Pressable>
      </View> : null}
      {list.status === 'ready' ? <View accessibilityLiveRegion="polite">
        {list.accounts.length === 0 && !list.next ? <View style={styles.message}>
          <Text style={styles.note}>NO BLOCKED ACCOUNTS</Text>
          <Text style={styles.body}>accounts you block will appear here.</Text>
        </View> : null}
        {list.accounts.map((account) => <BlockedRow key={account.id} owner={owner} account={account} onRemoved={list.removed} />)}
        {list.next ? <View style={styles.message}>
          {list.moreError ? <Text style={styles.error} accessibilityRole="alert">couldn’t load more accounts — try again.</Text> : null}
          <Pressable onPress={() => { void list.loadMore(); }} disabled={list.loadingMore} accessibilityRole="button" accessibilityLabel="load more blocked accounts" style={styles.actionTarget}>
            <Text style={styles.action}>{list.loadingMore ? 'loading more…' : list.moreError ? 'try again' : 'load more'}</Text>
          </Pressable>
        </View> : null}
      </View> : null}
    </ScrollView>
  );
}

function BlockedRow({ owner, account, onRemoved }: { owner: string; account: BlockedAccount; onRemoved: (id: string) => void }) {
  const name = account.handle ? `@${account.handle}` : 'account without a handle';
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const alive = useRef(true);
  const flight = useRef(false);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const remove = async () => {
    if (!alive.current || flight.current) return;
    flight.current = true;
    setPending(true);
    setBusy(true);
    setError(false);
    try {
      await unblockUser(owner, account.id);
      if (alive.current) onRemoved(account.id);
    } catch {
      if (alive.current) setError(true);
    } finally {
      flight.current = false;
      if (alive.current) setBusy(false);
    }
  };
  return <View style={styles.row}>
    <Text style={styles.name}>{name}</Text>
    {confirming ? <View style={styles.message}>
      <Text style={styles.body}>unblock {name}? their public quests can appear in your feed again.</Text>
      {error ? <Text style={styles.error} accessibilityRole="alert">couldn’t confirm unblocking — try again.</Text> : null}
      <Pressable onPress={() => { void remove(); }} disabled={busy} accessibilityRole="button" accessibilityLabel={`unblock ${name}`} style={styles.actionTarget}>
        <Text style={styles.action}>{busy ? 'unblocking…' : 'unblock'}</Text>
      </Pressable>
      {!pending ? <Pressable onPress={() => setConfirming(false)} accessibilityRole="button" style={styles.actionTarget}><Text style={styles.cancel}>keep blocked</Text></Pressable> : null}
    </View> : <Pressable onPress={() => setConfirming(true)} accessibilityRole="button" accessibilityLabel={`unblock ${name}`} style={styles.actionTarget}><Text style={styles.action}>unblock</Text></Pressable>}
  </View>;
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: color.ground },
  content: { paddingHorizontal: layout.pageMargin, gap: space.xl },
  title: { ...type.detailTitle, color: color.ink, marginTop: space.md },
  body: { ...type.secondary, color: color.inkMuted, maxWidth: 440 },
  note: { ...type.microLabel, color: color.inkMuted },
  name: { ...type.listTitle, color: color.ink },
  row: { paddingVertical: space.lg, borderTopWidth: 1, borderColor: color.rule },
  message: { gap: space.sm },
  actionTarget: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' },
  action: { ...type.body, color: color.ink, textDecorationLine: 'underline' },
  cancel: { ...type.secondary, color: color.inkMuted, textDecorationLine: 'underline' },
  error: { ...type.secondary, color: color.error },
});
