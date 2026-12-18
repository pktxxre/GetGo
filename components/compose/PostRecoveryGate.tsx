import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useSession } from '../../lib/auth';
import { clearPendingPosts, forgetPendingPost, loadPendingPosts, type PendingPost } from '../../lib/postRecovery';
import { recoverPost } from '../../lib/posts';
import { useDelayedLoading } from '../../hooks/useDelayedLoading';
import { color, layout, space, type } from '../../theme/tokens';
import { BackLink } from '../shell/BackLink';
import { StateScreen } from '../shell/StateScreen';
import { AuthSheet } from '../auth/AuthSheet';
import { isHandleRequired } from '../../lib/profile';

/** Check on entry after session restoration, not during a stranger's in-progress auth flow.
 * The child composer must stay mounted while OTP establishes its session/claims a handle. */
export function PostRecoveryGate({ children }: { children: ReactNode }) {
  const { session, initializing } = useSession();
  const uid = session?.user?.id ?? null;
  const insets = useSafeAreaInsets();
  const [owner, setOwner] = useState<string | null | undefined>(undefined);
  const [pending, setPending] = useState<PendingPost[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [forgetting, setForgetting] = useState(false);
  // create_post refuses a kept attempt from a handle-less author (034). Resume onboarding for
  // this account, then re-check the same frozen request — once, never a sheet ↔ check loop.
  const [resumeFor, setResumeFor] = useState<string | null>(null);
  const afterResume = useRef(false);
  const flight = useRef(false);
  const alive = useRef(true);
  const currentUid = useRef(uid);
  currentUid.current = uid;
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  useEffect(() => {
    if (!initializing && owner === undefined) setOwner(uid);
  }, [initializing, uid, owner]);
  useEffect(() => {
    if (owner === undefined) return;
    let live = true;
    setLoading(true);
    setLoadError(false);
    (owner ? loadPendingPosts(owner) : Promise.resolve([]))
      .then((records) => { if (live) setPending(records); })
      .catch(() => { if (live) setLoadError(true); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [owner, revision]);
  useEffect(() => { setForgetting(false); setError(null); setResumeFor(null); }, [uid]);

  const checking = !!initializing || owner === undefined || (owner === uid && loading);
  const showLoading = useDelayedLoading(checking);
  if (checking || showLoading) {
    return <View style={[styles.page, { paddingTop: insets.top + space.sm }]}>
      <BackLink />
      {showLoading ? <Text style={styles.meta} accessibilityLiveRegion="polite">developing…</Text> : null}
    </View>;
  }
  // A signed-out or different account must not see the previous owner's private text.
  if (owner !== uid || (!loadError && pending.length === 0)) return children;

  const record = pending[0];
  const checkPost = async () => {
    if (!record || flight.current || uid !== record.owner) return;
    flight.current = true;
    setBusy(true);
    setError(null);
    try {
      const result = await recoverPost(record);
      if (alive.current && currentUid.current === record.owner) router.replace(`/quest/${result.post.id}`);
    } catch (e) {
      if (alive.current && currentUid.current === record.owner && isHandleRequired(e) && !afterResume.current) setResumeFor(record.owner);
      else if (alive.current && currentUid.current === record.owner) setError('couldn’t check that — your attempt is still kept. try again.');
    } finally {
      flight.current = false;
      if (alive.current) setBusy(false);
    }
  };
  const forget = async () => {
    if (!owner || uid !== owner || flight.current) return;
    flight.current = true;
    setBusy(true);
    setError(null);
    try {
      if (loadError) await clearPendingPosts(owner);
      else await forgetPendingPost(owner, record.request.p_post_id);
      if (alive.current) {
        setPending((records) => records.slice(1));
        setLoadError(false);
        setForgetting(false);
      }
    } catch {
      if (alive.current) setError('couldn’t forget the reminder — give it another go.');
    } finally {
      flight.current = false;
      if (alive.current) setBusy(false);
    }
  };
  const forgetControls = <View style={styles.forget}>
    {forgetting ? <>
      <Text style={styles.body}>this only forgets the local reminder. it won’t delete a post or its photo. check your log before posting the same quest again.</Text>
      <Pressable onPress={forget} disabled={busy} accessibilityRole="button" style={styles.linkTarget}>
        <Text style={styles.link}>forget the reminder</Text>
      </Pressable>
      <Pressable onPress={() => setForgetting(false)} disabled={busy} accessibilityRole="button" style={styles.linkTarget}>
        <Text style={styles.link}>keep it</Text>
      </Pressable>
    </> : <Pressable onPress={() => setForgetting(true)} disabled={busy} accessibilityRole="button" style={styles.linkTarget}>
      <Text style={styles.link}>{loadError ? 'clear local reminders' : 'forget this attempt'}</Text>
    </Pressable>}
  </View>;

  if (loadError) return <View style={styles.container}>
    <StateScreen kind="failed" body="couldn’t read your kept post attempts. try again, or clear their local reminders below." onPrimary={() => setRevision((v) => v + 1)} />
    <View style={styles.footer}>
      {error ? <Text style={styles.error} accessibilityRole="alert">{error}</Text> : null}
      {forgetControls}
    </View>
  </View>;

  if (record && resumeFor && resumeFor === uid && resumeFor === record.owner) {
    return <AuthSheet title="finish your post" resumeUid={resumeFor} onClose={() => setResumeFor(null)} onAuthed={() => {
      setResumeFor(null);
      afterResume.current = true;
      void checkPost();
    }} />;
  }

  return <ScrollView role="region" accessibilityLabel="kept post recovery" style={styles.container} contentContainerStyle={[styles.page, { paddingTop: insets.top + space.sm, paddingBottom: insets.bottom + space.xxl }]}>
    <BackLink />
    <View style={styles.block}>
      <Text style={styles.meta}>KEPT POST · {record.request.p_visibility.toUpperCase()}</Text>
      <Text style={styles.title}>pick up where you left off</Text>
      <Text style={styles.body}>your last post may have gone through. check or finish it without posting twice — no need to choose your photo again.</Text>
      <View style={styles.summary}>
        <Text style={styles.questTitle}>{record.request.p_title || 'your sidequest'}</Text>
        {record.request.p_caption ? <Text style={styles.caption}>{record.request.p_caption}</Text> : null}
      </View>
      {pending.length > 1 ? <Text style={styles.meta}>{pending.length} KEPT ATTEMPTS · OLDEST FIRST</Text> : null}
      {error ? <Text style={styles.error} accessibilityRole="alert" accessibilityLiveRegion="polite">{error}</Text> : null}
      <Pressable onPress={() => { afterResume.current = false; void checkPost(); }} disabled={busy} accessibilityRole="button" accessibilityLabel="check post" style={[styles.primary, busy && styles.disabled]}>
        <Text style={styles.primaryLabel}>{busy ? 'checking…' : 'check post'}</Text>
      </Pressable>
      {forgetControls}
    </View>
  </ScrollView>;
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: color.ground },
  page: { flexGrow: 1, backgroundColor: color.ground, paddingHorizontal: layout.pageMargin, gap: space.xl },
  block: { maxWidth: 440, gap: space.lg, marginTop: space.xl },
  meta: { ...type.microLabel, color: color.inkMuted },
  title: { ...type.detailTitle, color: color.ink },
  body: { ...type.secondary, color: color.inkMuted },
  summary: { borderTopWidth: 1, borderBottomWidth: 1, borderColor: color.rule, paddingVertical: space.lg, gap: space.sm },
  questTitle: { ...type.listTitle, color: color.ink },
  caption: { ...type.body, color: color.ink },
  primary: { minHeight: 56, borderRadius: layout.radiusButton, backgroundColor: color.ink, alignItems: 'center', justifyContent: 'center' },
  primaryLabel: { ...type.buttonLabel, color: color.ground },
  disabled: { opacity: 0.55 },
  forget: { gap: space.sm },
  linkTarget: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' },
  link: { ...type.dataLine, color: color.inkMuted, textDecorationLine: 'underline' },
  error: { ...type.secondary, color: color.error },
  footer: { padding: layout.pageMargin, gap: space.md },
});
