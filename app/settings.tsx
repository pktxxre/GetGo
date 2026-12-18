import { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { color, layout, space, type } from '../theme/tokens';
import { useSession } from '../lib/auth';
import { fetchMyHandle } from '../lib/profile';
import { deleteAccount } from '../lib/account';
import { contactSupport } from '../lib/support';
import { BackLink } from '../components/shell/BackLink';
import { AuthSheet } from '../components/auth/AuthSheet';

/**
 * The account surface — the only place `sign out` and, more importantly, `delete account` live.
 * App Store review requires an in-app delete path; the RPC + client contract shipped in 023 /
 * lib/account, but nothing could reach them until this screen. Reached from `/you`.
 *
 * Delete is a tombstone, not a cascade (023): your posted quests stay in the archive so other
 * people's rarity counts and stamped ordinals don't silently shift — that's a load-bearing
 * invariant (CLAUDE.md), and the confirm copy says so plainly rather than promising a clean
 * erase we deliberately don't do. The confirm is a second, explicit step because the action is
 * irreversible and signs you out for good. Red is never a button here (DESIGN colour rule) — the
 * destructive action is ink; the warning leans on brick `error`, never pure red.
 */
export default function SettingsScreen() {
  const { session, initializing, signOut } = useSession();
  // Reached from /you, but cold links must wait for auth restoration before redirecting.
  useEffect(() => {
    if (!initializing && !session) router.replace('/');
  }, [session, initializing]);
  if (initializing || !session) return null;

  // Identity, confirmations, errors and in-flight actions belong to this account, not the
  // route. Token refresh keeps the component; switching accounts discards the old lifetime.
  return <AccountSettings key={session.user.id} uid={session.user.id} email={session.user.email ?? null} signOut={signOut} />;
}

function AccountSettings({ uid, email, signOut }: { uid: string; email: string | null; signOut: () => Promise<void> }) {
  const insets = useSafeAreaInsets();

  // Keyed by account (see SettingsScreen), so state never crosses users. A readable NULL is
  // unfinished onboarding; a failed read is an explicit retry, never an assumed missing handle.
  const [profile, setProfile] = useState<{ status: 'loading' | 'ready' | 'missing' | 'error'; handle: string | null }>(
    { status: 'loading', handle: null });
  const [profileRevision, setProfileRevision] = useState(0);
  const [resuming, setResuming] = useState(false);
  const handle = profile.handle;
  const [confirming, setConfirming] = useState(false);
  const [busyAction, setBusyAction] = useState<'signOut' | 'delete' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [signOutError, setSignOutError] = useState(false);
  const alive = useRef(true);
  const flight = useRef(false);
  const busy = busyAction !== null;
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  useEffect(() => {
    let live = true;
    setProfile({ status: 'loading', handle: null });
    fetchMyHandle(uid)
      .then((h) => live && setProfile({ status: h ? 'ready' : 'missing', handle: h }))
      .catch(() => live && setProfile({ status: 'error', handle: null }));
    return () => {
      live = false;
    };
  }, [uid, profileRevision]);

  const doSignOut = async () => {
    if (!alive.current || flight.current) return;
    flight.current = true;
    setSignOutError(false);
    setBusyAction('signOut');
    try {
      await signOut();
      if (alive.current) router.replace('/');
    } catch {
      if (alive.current) setSignOutError(true);
    } finally {
      flight.current = false;
      if (alive.current) setBusyAction(null);
    }
  };

  const doDelete = async () => {
    if (!alive.current || flight.current) return;
    flight.current = true;
    setError(null);
    setBusyAction('delete');
    try {
      await deleteAccount();
      if (alive.current) router.replace('/');
    } catch {
      if (alive.current) setError('couldn’t delete your account — give it another go.');
    } finally {
      flight.current = false;
      if (alive.current) setBusyAction(null);
    }
  };

  if (resuming) {
    return <AuthSheet title="pick your handle" resumeUid={uid} onClose={() => setResuming(false)} onAuthed={() => {
      setResuming(false);
      setProfileRevision((revision) => revision + 1);
    }} />;
  }

  return (
    <ScrollView
      style={styles.page}
      contentContainerStyle={[
        styles.content,
        { paddingTop: insets.top + space.sm, paddingBottom: insets.bottom + space.huge },
      ]}
    >
      <BackLink />
      <Text style={styles.title}>settings</Text>

      <View style={styles.section}>
        <Text style={styles.sectionLabel}>SIGNED IN AS</Text>
        {handle ? <Text style={styles.identity}>@{handle}</Text> : null}
        {profile.status === 'missing' ? <>
          <Text style={styles.email}>no handle yet — your quests need a byline.</Text>
          <Pressable onPress={() => { if (!busy) setResuming(true); }} disabled={busy} hitSlop={8} accessibilityRole="button">
            <Text style={styles.action}>pick your handle</Text>
          </Pressable>
        </> : null}
        {profile.status === 'error' ? <>
          <Text style={styles.email} accessibilityRole="alert">couldn’t load your profile.</Text>
          <Pressable onPress={() => setProfileRevision((revision) => revision + 1)} hitSlop={8}
            accessibilityRole="button" accessibilityLabel="retry profile">
            <Text style={styles.action}>retry profile</Text>
          </Pressable>
        </> : null}
        {email ? <Text style={styles.email}>{email}</Text> : null}
      </View>

      <View style={styles.rule} />

      <View style={styles.section}>
        <Pressable
          onPress={doSignOut}
          hitSlop={8}
          disabled={busy}
          accessibilityRole="button"
          accessibilityLabel="sign out"
          style={busy && styles.deleteButtonDisabled}
        >
          <Text style={styles.action}>{busyAction === 'signOut' ? 'signing out…' : 'sign out'}</Text>
        </Pressable>
        {signOutError ? <Text style={styles.error} accessibilityRole="alert">couldn’t sign out — give it another go.</Text> : null}
      </View>

      <View style={styles.rule} />

      {/* App Store Guideline 1.2: the content policy and a published contact must be reachable. */}
      <Pressable onPress={() => router.push('/blocked')} accessibilityRole="button" style={{ minHeight: 44, justifyContent: 'center' }}>
        <Text style={styles.action}>blocked accounts</Text>
      </Pressable>
      <Pressable onPress={() => router.push('/guidelines')} hitSlop={8} accessibilityRole="button">
        <Text style={styles.action}>community guidelines</Text>
      </Pressable>
      {/* The privacy policy is also the URL App Store Connect requires (see TESTFLIGHT.md) —
          it ships as a route so the web export publishes it at /privacy. */}
      <Pressable onPress={() => router.push('/privacy')} hitSlop={8} accessibilityRole="button">
        <Text style={styles.action}>privacy</Text>
      </Pressable>
      <Pressable onPress={() => contactSupport()} hitSlop={8} accessibilityRole="button">
        <Text style={styles.action}>contact us</Text>
      </Pressable>

      <View style={styles.rule} />

      {/* Delete lives at the bottom, behind a confirm — the one irreversible move on the account. */}
      {confirming ? (
        <View style={styles.confirm} accessibilityLiveRegion="polite">
          <Text style={styles.confirmTitle}>delete your account?</Text>
          <Text style={styles.confirmBody}>
            this signs you out for good and frees your handle. the quests you’ve already posted stay
            in the archive — they’re part of other people’s history — but you won’t be able to sign
            back in. there’s no undo.
          </Text>
          {error ? <Text style={styles.error}>{error}</Text> : null}
          <Pressable
            style={[styles.deleteButton, busy && styles.deleteButtonDisabled]}
            disabled={busy}
            onPress={doDelete}
            accessibilityRole="button"
            accessibilityLabel="delete my account for good"
          >
            <Text style={styles.deleteLabel}>{busyAction === 'delete' ? 'deleting…' : 'delete it for good'}</Text>
          </Pressable>
          <Pressable onPress={() => setConfirming(false)} hitSlop={8} disabled={busy} accessibilityRole="button">
            <Text style={styles.keep}>keep it</Text>
          </Pressable>
        </View>
      ) : (
        <Pressable onPress={() => setConfirming(true)} hitSlop={8} disabled={busy} accessibilityRole="button">
          <Text style={styles.danger}>delete account</Text>
        </Pressable>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: color.ground },
  content: {
    paddingHorizontal: layout.pageMargin,
    gap: space.xl,
  },
  title: { ...type.detailTitle, color: color.ink, marginTop: space.md },
  section: { gap: space.sm },
  sectionLabel: { ...type.microLabel, color: color.inkMuted },
  identity: { ...type.listTitle, color: color.ink },
  email: { ...type.secondary, color: color.inkMuted },
  rule: { height: 1, backgroundColor: color.rule },
  action: { ...type.body, color: color.ink },
  danger: { ...type.body, color: color.error },
  confirm: { gap: space.lg },
  confirmTitle: { ...type.listTitle, color: color.ink },
  confirmBody: { ...type.secondary, color: color.inkMuted },
  error: { ...type.secondary, color: color.error },
  deleteButton: {
    height: 56,
    borderRadius: layout.radiusButton,
    backgroundColor: color.ink,
    alignItems: 'center',
    justifyContent: 'center',
  },
  deleteButtonDisabled: { opacity: 0.4 },
  deleteLabel: { ...type.buttonLabel, color: color.ground },
  keep: { ...type.dataLine, color: color.inkMuted, textDecorationLine: 'underline', alignSelf: 'center' },
});
