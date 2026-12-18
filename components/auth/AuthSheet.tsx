import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { color, layout, space, type } from '../../theme/tokens';
import { useSession } from '../../lib/auth';
import { claimHandle, fetchMyHandle, HandleTakenError, validateHandle } from '../../lib/profile';

/**
 * The one auth surface. A signed-out visitor taps `save it` and lands here: email → a 6-digit
 * code → (first time only) pick a handle → in. No password, no social buttons on the funnel
 * (DESIGN.md voice; see lib/auth). It captures the identity a save needs at the exact moment
 * intent is highest.
 *
 * The handle step only appears the first time — `users.handle` is NULL until claimed (C6), so a
 * returning user skips straight through to `onAuthed`. This is the whole of onboarding: a name,
 * once, so quests have a byline instead of `@null`.
 *
 * Errors surface inline under the field — never a toast, never a modal alert (DESIGN.md →
 * Action failures). `onAuthed` fires once there's a usable identity (verified + handled).
 */
export function AuthSheet({
  onClose,
  onAuthed,
  title = 'save it to your log',
  resumeUid,
}: {
  onClose: () => void;
  onAuthed: () => void;
  /** Names what signing in is *for*. Defaults to the save gate; `you` and `post` pass their own. */
  title?: string;
  /**
   * Resume unfinished onboarding for an already-restored session: skip email/code entirely
   * (there is no code to replay) and start at a fresh profile read for exactly this account.
   * Ignored unless it is the current session's user.
   */
  resumeUid?: string;
}) {
  const { session, sendCode, verifyCode } = useSession();
  const uid = session?.user.id ?? null;
  const currentUid = useRef(uid);
  currentUid.current = uid;
  const resuming = useRef(!!resumeUid && resumeUid === uid).current;
  const [step, setStep] = useState<'email' | 'code' | 'profile' | 'handle'>(resuming ? 'profile' : 'email');
  const [email, setEmail] = useState('');
  const [codeText, setCodeText] = useState('');
  const [handleText, setHandleText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [verifiedUid, setVerifiedUid] = useState<string | null>(resuming ? uid : null);
  const alive = useRef(true);
  const flight = useRef<object | null>(null);
  const completed = useRef(false);
  const profileAttempted = useRef(false);
  const flow = useRef({ entryUid: uid, observedUid: uid, candidateUid: null as string | null,
    owner: (resuming ? uid : null) as string | null, verifying: false, invalid: false });
  // Preserve the expected anonymous → verified transition, not arbitrary account changes.
  // Invalidate during render so old inputs/replies cannot survive until an effect runs.
  if (uid !== flow.current.observedUid) {
    if (uid && uid === flow.current.owner) { /* confirmed OTP identity arrived via the provider */ }
    else if (flow.current.verifying && flow.current.entryUid === null &&
      flow.current.observedUid === null && flow.current.candidateUid === null && uid) flow.current.candidateUid = uid;
    else flow.current.invalid = true;
    flow.current.observedUid = uid;
  }
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const live = () => alive.current && !flow.current.invalid;
  const owns = (owner: string) => live() && flow.current.owner === owner && currentUid.current === owner;
  const begin = () => {
    if (!live() || flight.current || completed.current) return null;
    const operation = {};
    flight.current = operation;
    setError(null); setBusy(true);
    return operation;
  };
  const end = (operation: object) => {
    if (flight.current !== operation) return;
    flight.current = null;
    if (live()) setBusy(false);
  };
  const finish = (owner: string) => {
    if (!owns(owner) || completed.current) return;
    completed.current = true;
    onAuthed();
  };
  const close = () => { alive.current = false; onClose(); };

  const send = async () => {
    const operation = begin();
    if (!operation) return;
    try {
      await sendCode(email);
      if (live()) setStep('code');
    } catch {
      if (live()) setError('that email didn’t work. check it and try again.');
    } finally { end(operation); }
  };

  const verify = async () => {
    if (flow.current.owner) return;
    const operation = begin();
    if (!operation) return;
    flow.current.verifying = true;
    try {
      const owner = await verifyCode(email, codeText);
      if (!live()) return;
      if ((currentUid.current && currentUid.current !== owner) ||
        (flow.current.candidateUid && flow.current.candidateUid !== owner)) {
        flow.current.invalid = true;
        setBusy(false);
        return;
      }
      flow.current.owner = owner;
      end(operation);
      setVerifiedUid(owner);
      setCodeText(''); // A verified code is consumed; profile retries must never replay it.
      setStep('profile');
    } catch {
      if (live() && currentUid.current === flow.current.entryUid) setError('that code didn’t match. check it, or send a new one.');
      else if (live()) { flow.current.invalid = true; setBusy(false); }
    } finally {
      flow.current.verifying = false;
      end(operation);
    }
  };

  const checkProfile = async () => {
    if (!verifiedUid || !owns(verifiedUid)) return;
    const operation = begin();
    if (!operation) return;
    let existing: string | null;
    try { existing = await fetchMyHandle(verifiedUid); }
    catch {
      if (owns(verifiedUid)) setError(resuming ? 'we couldn’t load your profile. try again.' : 'your code worked, but we couldn’t load your profile. try again.');
      return;
    } finally { end(operation); }
    if (!owns(verifiedUid)) return;
    if (existing) finish(verifiedUid);
    else setStep('handle');
  };
  useEffect(() => {
    if (step === 'profile' && verifiedUid && uid === verifiedUid && !profileAttempted.current && live()) {
      profileAttempted.current = true;
      void checkProfile();
    }
  }, [step, uid, verifiedUid]);

  const claim = async () => {
    if (!verifiedUid || !owns(verifiedUid)) return;
    const invalid = validateHandle(handleText);
    if (invalid) {
      setError(invalid);
      return;
    }
    const operation = begin();
    if (!operation) return;
    try { await claimHandle(handleText, verifiedUid); }
    catch (e) {
      if (owns(verifiedUid)) setError(e instanceof HandleTakenError ? 'that one’s taken. try another.' : 'couldn’t save that — give it another go.');
      return;
    } finally { end(operation); }
    finish(verifiedUid);
  };

  return (
    <View style={styles.overlay}>
      <View style={styles.sheet}>
        <Pressable onPress={close} hitSlop={12} accessibilityRole="button" accessibilityLabel="close">
          <Text style={styles.close}>← BACK</Text>
        </Pressable>

        {flow.current.invalid ? <Text style={styles.body}>your sign-in changed — close this and try again.</Text> : <>
        <Text style={styles.title}>{step === 'handle' ? 'pick your handle' : step === 'profile' ? 'finish signing in' : title}</Text>

        {step === 'profile' ? (
          <>
            <Text style={styles.body}>{resuming ? 'you’re signed in — just checking your profile.' : 'no need to enter your code again.'}</Text>
            {error ? <Text style={styles.error} accessibilityRole="alert">{error}</Text> : null}
            <Pressable style={[styles.button, (busy || !error) && styles.buttonDisabled]}
              disabled={busy || !error || uid !== verifiedUid} onPress={checkProfile}
              accessibilityRole="button" accessibilityLabel="retry profile">
              <Text style={styles.buttonLabel}>{busy || !error ? 'checking…' : 'retry profile'}</Text>
            </Pressable>
          </>
        ) : step === 'code' ? (
          <>
            <Text style={styles.body}>we sent a code to {email}.</Text>
            <TextInput
              style={styles.input}
              value={codeText}
              onChangeText={setCodeText}
              placeholder="6-digit code"
              placeholderTextColor={color.inkMuted}
              keyboardType="number-pad"
              inputMode="numeric"
              maxLength={6}
              autoFocus
              editable={!busy}
              accessibilityLabel="6-digit code"
            />
            {error ? <Text style={styles.error}>{error}</Text> : null}
            <Pressable
              style={[styles.button, (codeText.length < 6 || busy) && styles.buttonDisabled]}
              disabled={codeText.length < 6 || busy}
              onPress={verify}
              accessibilityRole="button"
            >
              <Text style={styles.buttonLabel}>{busy ? 'checking…' : 'let me in'}</Text>
            </Pressable>
            <Pressable disabled={busy} onPress={() => { if (live() && !flight.current) { setStep('email'); setCodeText(''); setError(null); } }} hitSlop={8}>
              <Text style={styles.secondary}>use a different email</Text>
            </Pressable>
          </>
        ) : step === 'handle' ? (
          <>
            <Text style={styles.body}>this is how you’ll show up on your quests.</Text>
            <View style={styles.handleRow}>
              <Text style={styles.at}>@</Text>
              <TextInput
                style={styles.handleInput}
                value={handleText}
                onChangeText={setHandleText}
                placeholder="yourname"
                placeholderTextColor={color.inkMuted}
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="username-new"
                maxLength={20}
                autoFocus
                editable={!busy}
                accessibilityLabel="your handle"
              />
            </View>
            {error ? <Text style={styles.error}>{error}</Text> : null}
            <Pressable
              style={[styles.button, (!handleText || busy) && styles.buttonDisabled]}
              disabled={!handleText || busy}
              onPress={claim}
              accessibilityRole="button"
            >
              <Text style={styles.buttonLabel}>{busy ? 'claiming…' : 'claim it'}</Text>
            </Pressable>
          </>
        ) : (
          <>
            <Text style={styles.body}>we’ll email you a code. no password.</Text>
            <TextInput
              style={styles.input}
              value={email}
              onChangeText={setEmail}
              placeholder="you@email.com"
              placeholderTextColor={color.inkMuted}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="email-address"
              inputMode="email"
              autoFocus
              editable={!busy}
              accessibilityLabel="your email"
            />
            {error ? <Text style={styles.error}>{error}</Text> : null}
            <Pressable
              style={[styles.button, (!email || busy) && styles.buttonDisabled]}
              disabled={!email || busy}
              onPress={send}
              accessibilityRole="button"
            >
              <Text style={styles.buttonLabel}>{busy ? 'sending…' : 'send me a code'}</Text>
            </Pressable>
          </>
        )}
        </>}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: color.ground,
    justifyContent: 'center',
    paddingHorizontal: layout.pageMargin,
  },
  sheet: {
    gap: space.lg,
    maxWidth: 340,
    width: '100%',
    alignSelf: 'center',
  },
  close: {
    ...type.dataLine,
    color: color.ink,
  },
  title: {
    ...type.detailTitle,
    color: color.ink,
  },
  body: {
    ...type.secondary,
    color: color.inkMuted,
  },
  input: {
    ...type.body,
    color: color.ink,
    borderBottomWidth: 1,
    borderBottomColor: color.rule,
    paddingVertical: space.sm,
  },
  handleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: 1,
    borderBottomColor: color.rule,
  },
  at: {
    ...type.body,
    color: color.inkMuted,
    paddingVertical: space.sm,
  },
  handleInput: {
    ...type.body,
    color: color.ink,
    flex: 1,
    paddingVertical: space.sm,
  },
  error: {
    ...type.secondary,
    color: color.error,
  },
  button: {
    height: 56,
    borderRadius: layout.radiusButton,
    backgroundColor: color.ink,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonDisabled: {
    opacity: 0.4,
  },
  buttonLabel: {
    ...type.buttonLabel,
    color: color.ground,
  },
  secondary: {
    ...type.dataLine,
    color: color.inkMuted,
    textDecorationLine: 'underline',
    alignSelf: 'flex-start',
  },
});
