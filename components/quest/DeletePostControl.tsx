import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { useSession } from '../../lib/auth';
import { deletePost } from '../../lib/deletePost';
import { contactSupport } from '../../lib/support';
import { color, layout, space, type } from '../../theme/tokens';

/** In-place, owner-only confirmation. An uncertain outcome stays retryable at the same ID. */
export function DeletePostControl({ postId, authorId }: { postId: string; authorId: string }) {
  const { session } = useSession();
  const uid = session?.user.id;
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sending = useRef(false);
  const alive = useRef(true);
  const currentUid = useRef(uid);
  currentUid.current = uid;
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => { setConfirming(false); setPending(false); setError(null); }, [postId, uid]);
  if (uid !== authorId) return null;

  const remove = async () => {
    if (sending.current) return;
    sending.current = true;
    setPending(true); // An uncertain reply is not an opportunity to promise the post was kept.
    setBusy(true);
    setError(null);
    try {
      await deletePost(postId);
      if (alive.current && currentUid.current === authorId) router.replace('/you');
    } catch {
      if (alive.current && currentUid.current === authorId) setError('couldn’t confirm removal — try again to check.');
    } finally {
      sending.current = false;
      if (alive.current) setBusy(false);
    }
  };

  if (!confirming) return <Pressable onPress={() => setConfirming(true)} accessibilityRole="button" style={styles.linkTarget}>
    <Text style={styles.link}>remove this post</Text>
  </Pressable>;

  return <View style={styles.confirm} accessibilityLiveRegion="polite">
    <Text style={styles.title}>remove this post?</Text>
    <Text style={styles.body}>this takes it out of the feed and your log. your completion still counts, so nobody else’s stamps change. there’s no undo.</Text>
    <Text style={styles.body}>photo links already shared may still work. contact us if you need the photo itself removed.</Text>
    <Pressable onPress={() => contactSupport()} disabled={busy} accessibilityRole="button" style={styles.linkTarget}>
      <Text style={styles.link}>contact us</Text>
    </Pressable>
    {error ? <Text style={styles.error} accessibilityRole="alert">{error}</Text> : null}
    <Pressable onPress={remove} disabled={busy} accessibilityRole="button" accessibilityLabel="remove post for good" style={[styles.button, busy && styles.disabled]}>
      <Text style={styles.buttonLabel}>{busy ? 'removing…' : 'remove it for good'}</Text>
    </Pressable>
    {!pending ? <Pressable onPress={() => setConfirming(false)} disabled={busy} accessibilityRole="button" style={styles.linkTarget}>
      <Text style={styles.link}>keep it</Text>
    </Pressable> : null}
  </View>;
}

const styles = StyleSheet.create({
  confirm: { gap: space.md, borderTopWidth: 1, borderColor: color.rule, paddingTop: space.lg },
  title: { ...type.listTitle, color: color.ink },
  body: { ...type.secondary, color: color.inkMuted },
  linkTarget: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' },
  link: { ...type.dataLine, color: color.inkMuted, textDecorationLine: 'underline' },
  error: { ...type.secondary, color: color.error },
  button: { minHeight: 56, borderRadius: layout.radiusButton, backgroundColor: color.ink, alignItems: 'center', justifyContent: 'center' },
  buttonLabel: { ...type.buttonLabel, color: color.ground },
  disabled: { opacity: 0.55 },
});
