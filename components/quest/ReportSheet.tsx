import { useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { color, layout, space, type } from '../../theme/tokens';
import { REPORT_REASONS, reportPost, type ReportReason } from '../../lib/reports';

/**
 * The report sheet (W3 / Guideline 1.2). Reached from a muted "report this quest" link on quest
 * detail. Same full-bleed bone overlay as the AuthSheet — no toast, errors inline. Pick a reason,
 * optionally say more, send. On success it swaps to a plain acknowledgement: we don't promise a
 * specific outcome (moderation is out of band), just that it was received.
 *
 * A duplicate (you already flagged this post) is surfaced kindly rather than as a raw error — the
 * DB's one-per-reporter unique key is the guard, the client just reads the code.
 */
type ReportProps = {
  postId: string;
  reporterId: string;
  onClose: () => void;
};

export function ReportSheet(props: ReportProps) {
  return <ReportForm key={JSON.stringify([props.postId, props.reporterId])} {...props} />;
}

function ReportForm({
  postId,
  reporterId,
  onClose,
}: ReportProps) {
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const sending = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  const submit = async () => {
    if (!reason || sending.current || !alive.current) return;
    sending.current = true;
    setError(null);
    setBusy(true);
    try {
      await reportPost(postId, reporterId, reason, note);
      if (alive.current) setDone(true);
    } catch (e) {
      const code = (e as { code?: string })?.code;
      if (alive.current) setError(
        code === '23505'
          ? 'you’ve already reported this one — we’re on it.'
          : 'couldn’t send that — give it another go.',
      );
    } finally {
      sending.current = false;
      if (alive.current) setBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView style={styles.overlay} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.sheet}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
      >
        <Pressable onPress={onClose} hitSlop={12} accessibilityRole="button" accessibilityLabel="close">
          <Text style={styles.close}>← BACK</Text>
        </Pressable>

        {done ? (
          <>
            <Text style={styles.title}>thanks — we’ll take a look</Text>
            <Text style={styles.body}>a person reviews every report. this one’s in the queue.</Text>
            <Pressable style={styles.button} onPress={onClose} accessibilityRole="button">
              <Text style={styles.buttonLabel}>done</Text>
            </Pressable>
          </>
        ) : (
          <>
            <Text style={styles.title}>report this quest</Text>
            <Text style={styles.body}>what’s wrong with it? a person will take a look.</Text>

            <View style={styles.reasons}>
              {REPORT_REASONS.map((r) => {
                const active = reason === r.value;
                return (
                  <Pressable
                    key={r.value}
                    onPress={() => setReason(r.value)}
                    disabled={busy}
                    style={[styles.reason, active && styles.reasonActive]}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: active, disabled: busy }}
                    accessibilityLabel={r.label}
                  >
                    <Text style={[styles.reasonLabel, active && styles.reasonLabelActive]}>{r.label}</Text>
                  </Pressable>
                );
              })}
            </View>

            <TextInput
              style={styles.input}
              value={note}
              onChangeText={setNote}
              placeholder="anything else? (optional)"
              placeholderTextColor={color.inkMuted}
              multiline
              editable={!busy}
              maxLength={500}
              accessibilityLabel="anything else"
            />

            {error ? <Text style={styles.error}>{error}</Text> : null}

            <Pressable
              style={[styles.button, (!reason || busy) && styles.buttonDisabled]}
              disabled={!reason || busy}
              onPress={submit}
              accessibilityRole="button"
              accessibilityLabel="send report"
              accessibilityState={{ disabled: !reason || busy, busy }}
            >
              <Text style={styles.buttonLabel}>{busy ? 'sending…' : 'send report'}</Text>
            </Pressable>
          </>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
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
  },
  scroll: { flex: 1 },
  sheet: {
    flexGrow: 1,
    justifyContent: 'center',
    gap: space.lg,
    maxWidth: 340,
    width: '100%',
    alignSelf: 'center',
    paddingHorizontal: layout.pageMargin,
    paddingVertical: space.huge,
  },
  close: { ...type.dataLine, color: color.ink },
  title: { ...type.detailTitle, color: color.ink },
  body: { ...type.secondary, color: color.inkMuted },
  reasons: { gap: space.sm },
  reason: {
    borderWidth: 1,
    borderColor: color.rule,
    borderRadius: layout.radiusButton, // 4px — not a pill
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
  },
  reasonActive: {
    borderColor: color.ink,
    backgroundColor: color.surface,
  },
  reasonLabel: { ...type.body, color: color.inkMuted },
  reasonLabelActive: { color: color.ink },
  input: {
    ...type.body,
    color: color.ink,
    borderBottomWidth: 1,
    borderBottomColor: color.rule,
    paddingVertical: space.sm,
    minHeight: 44,
    textAlignVertical: 'top',
  },
  error: { ...type.secondary, color: color.error },
  button: {
    height: 56,
    borderRadius: layout.radiusButton,
    backgroundColor: color.ink,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonDisabled: { opacity: 0.4 },
  buttonLabel: { ...type.buttonLabel, color: color.ground },
});
