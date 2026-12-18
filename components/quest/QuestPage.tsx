import { useEffect, useRef, useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { color, layout, space, type } from '../../theme/tokens';
import { useQuest } from '../../hooks/useQuest';
import { useSession } from '../../lib/auth';
import { supabase } from '../../lib/supabase';
import { useQuestSave } from '../../hooks/useQuestSave';
import { useViewerScope } from '../../hooks/useViewerScope';
import { castRating, fetchMyRating, retractRating, type RatingValue } from '../../lib/ratings';
import { StateScreen } from '../shell/StateScreen';
import { GradedImage } from '../GradedImage';
import { StampBlock } from './StampBlock';
import { SaveStamp } from './SaveStamp';
import { AuthSheet } from '../auth/AuthSheet';
import { ReportSheet } from './ReportSheet';
import { Placeholder } from '../shell/Placeholder';
import { SHELL_COPY } from '../shell/copy';
import { receptionSentence } from '../../lib/format';
import { DeletePostControl } from './DeletePostControl';

export type HeroRect = { x: number; y: number; width: number; height: number };

type Props = {
  postId: string;
  /** Fallback photo from the feed row, so page one can paint its hero before the fetch lands. */
  previewUri?: string | null;
  previewAspect?: number | null;
  /** True while the zoom overlay is still flying over this page — hides the in-flow hero so
   *  the same photograph isn't on screen twice. */
  heroHidden?: boolean;
  /** Reports where the hero settled, so the host can fly the zoom overlay onto it exactly. */
  onHeroRect?: (rect: HeroRect) => void;
  /** Rendered into the hero's top-left corner by the host (the circular back chip). */
  topLeft?: React.ReactNode;
  /** Reports this page's vertical scroll offset. The host's drag-to-dismiss may only engage
   *  when the page is scrolled to the very top, or a downward flick mid-article would close
   *  the sheet instead of scrolling it. */
  onScrollY?: (y: number) => void;
};

/**
 * One quest, as a full page. Extracted from `app/quest/[id].tsx` so the sheet can hold several
 * at once and swipe between them — the carousel's pages are these.
 */
export function QuestPage({
  postId,
  previewUri,
  previewAspect,
  heroHidden,
  onHeroRect,
  topLeft,
  onScrollY,
}: Props) {
  const { quest, status, reload } = useQuest(postId);
  const { session } = useSession();
  const viewer = useViewerScope();
  const previewOwner = useRef({ key: viewer.key, invalidated: false });
  if (previewOwner.current.key !== viewer.key) previewOwner.current.invalidated = true;
  const insets = useSafeAreaInsets();
  // iOS keeps the photograph near the screen edge; the host's back chip separately respects
  // the safe area. A transparent modal does not move the hero below the status bar.
  const heroTop = Platform.OS === 'ios' ? space.md : insets.top + space.xs;

  const [removeSaveScope, setRemoveSaveScope] = useState<string | null>(null);
  const [showAuth, setShowAuth] = useState(false);

  // Reception is kept in local state so a cast rating updates the sentence live.
  const [awesome, setAwesome] = useState(0);
  const [couldBeCooler, setCouldBeCooler] = useState(0);
  const [myRating, setMyRating] = useState<RatingValue | null>(null);
  const [rateError, setRateError] = useState<string | null>(null);
  const [reportScope, setReportScope] = useState<string | null>(null);

  const templateId = quest?.templateId ?? null;
  const uid = session?.user?.id;
  const canRate = !!uid && !!quest && uid !== quest.authorId;
  const bookmark = useQuestSave(uid, postId, templateId);
  const saved = bookmark.saved;
  const saving = bookmark.busy;
  const saveScope = `${uid ?? ''}:${postId}`;
  const currentScope = useRef(saveScope);
  currentScope.current = saveScope;
  const alive = useRef(true);
  const ratingVersion = useRef(0);
  const ratingFlight = useRef<{ scope: string } | null>(null);
  useEffect(() => { alive.current = true; return () => { alive.current = false; ratingVersion.current++; }; }, []);
  const confirmingUnsave = saved && (removeSaveScope === saveScope || bookmark.pendingRemoval);
  useEffect(() => { if (!saved) setRemoveSaveScope(null); }, [saved, saveScope]);

  const heroRef = useRef<View>(null);
  const reportHero = () => {
    if (!onHeroRect) return;
    heroRef.current?.measureInWindow((x, y, width, height) => {
      if (width > 0 && height > 0) onHeroRect({ x, y, width, height });
    });
  };

  useEffect(() => {
    if (!quest) return;
    setAwesome(quest.awesome);
    setCouldBeCooler(quest.couldBeCooler);
  }, [viewer.key, quest?.id, quest?.awesome, quest?.couldBeCooler]);

  useEffect(() => {
    setMyRating(null);
    setRateError(null);
    const version = ++ratingVersion.current;
    if (!uid || !quest || uid === quest.authorId) return;
    let live = true;
    fetchMyRating(quest.id, uid)
      .then((v) => { if (live && currentScope.current === saveScope && ratingVersion.current === version) setMyRating(v); })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [uid, saveScope, quest?.id, quest?.authorId]);

  const onSavePress = () => {
    setRemoveSaveScope(null);
    if (uid) void bookmark.save(uid);
    else setShowAuth(true);
  };

  const onAuthed = async () => {
    setShowAuth(false);
    const { data } = await supabase.auth.getSession();
    const id = data.session?.user?.id;
    if (id) void bookmark.save(id);
  };

  // Tapping a rating: the one you already picked retracts it, the other switches. Optimistic.
  const onRate = async (value: RatingValue) => {
    if (!alive.current || !uid || !quest || ratingFlight.current?.scope === saveScope) return;
    const operation = { scope: saveScope };
    ratingFlight.current = operation;
    const version = ++ratingVersion.current;
    const prev = myRating;
    const next = prev === value ? null : value;
    const shift = (from: RatingValue | null, to: RatingValue | null) => {
      setAwesome((a) => a - (from === 'awesome' ? 1 : 0) + (to === 'awesome' ? 1 : 0));
      setCouldBeCooler((c) => c - (from === 'could_be_cooler' ? 1 : 0) + (to === 'could_be_cooler' ? 1 : 0));
    };
    setRateError(null);
    shift(prev, next);
    setMyRating(next);
    try {
      if (next === null) await retractRating(quest.id, uid);
      else await castRating(quest.id, uid, value);
    } catch {
      if (alive.current && currentScope.current === saveScope && ratingVersion.current === version) {
        shift(next, prev);
        setMyRating(prev);
        setRateError('couldn’t save that — give it another go.');
      }
    } finally {
      if (ratingFlight.current === operation) ratingFlight.current = null;
    }
  };

  if (status === 'notFound') return <StateScreen kind="notFound" />;
  if (status === 'error') return <StateScreen kind="failed" onPrimary={reload} />;

  const hero = quest?.photos[0];
  // Until the fetch lands, paint the photo the grid already had. Without this the carousel's
  // next page opens on an empty rectangle even though the tile's image is already cached.
  const heroUri = hero?.uri ?? (viewer.ready && !previewOwner.current.invalidated ? previewUri : null) ?? null;
  const heroAspect = previewAspect ?? 4 / 5;

  return (
    <View style={styles.container}>
      <ScrollView
        style={styles.page}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        scrollEventThrottle={16}
        onScroll={onScrollY ? (e) => onScrollY(e.nativeEvent.contentOffset.y) : undefined}
      >
        <View style={[styles.heroWrap, { paddingTop: heroTop }]}>
          <View ref={heroRef} collapsable={false} onLayout={reportHero}>
            {heroUri ? (
              <GradedImage
                source={{ uri: heroUri }}
                style={[styles.hero, { aspectRatio: heroAspect }, heroHidden && styles.heroHidden]}
                accessibilityLabel={quest?.caption ?? undefined}
              />
            ) : (
              <Placeholder aspectRatio={heroAspect} radius={layout.radiusPhoto} />
            )}
          </View>
          {topLeft}
        </View>

        {status === 'loading' || !quest ? (
          <View style={styles.body} accessibilityLiveRegion="polite">
            <Placeholder width="70%" height={30} radius={2} />
            <StampBlock effort={null} nerve={null} costPence={null} ordinal={null} />
            <Text style={styles.loadingLine}>{SHELL_COPY.loading}</Text>
          </View>
        ) : (
          <View style={styles.body}>
            {/* Actions sit directly under the photograph, above the fold on open, so the one
                verb a stranger gets is never scrolled past. `save it` is ink, never red. */}
            <View style={styles.actionRow}>
              {templateId && uid ? (
                <Pressable
                  onPress={() =>
                    router.push({ pathname: '/compose', params: { templateId, questTitle: quest.title ?? '' } })
                  }
                  style={styles.secondaryPill}
                  accessibilityRole="button"
                  accessibilityLabel="i did this too"
                >
                  <Text style={styles.secondaryPillLabel}>i did this too</Text>
                </Pressable>
              ) : (
                <View style={styles.actionSpacer} />
              )}

              <Pressable
                style={[styles.savePill, (saved || saving) && styles.savePillDisabled]}
                onPress={onSavePress}
                disabled={saved || saving}
                accessibilityRole="button"
                accessibilityLabel="save it"
              >
                <Text style={styles.saveLabel}>{saved ? 'saved' : saving ? 'saving…' : 'save it'}</Text>
              </Pressable>
            </View>

            {bookmark.error === 'save' ? <Text style={styles.saveError} accessibilityRole="alert">couldn’t save — give it another go.</Text> : null}
            {bookmark.error === 'read' ? <View>
              <Text style={styles.saveError} accessibilityRole="alert">couldn’t check your saved log — try again.</Text>
              <Pressable onPress={() => { void bookmark.check(); }} accessibilityRole="button" style={styles.savedLinkTarget}>
                <Text style={styles.savedLink}>try again</Text>
              </Pressable>
            </View> : null}
            {saved && uid ? (
              confirmingUnsave ? <View style={styles.unsave} accessibilityLiveRegion="polite">
                <Text style={styles.unsaveTitle}>remove from saved?</Text>
                <Text style={styles.unsaveBody}>just this quest in your saved list. the post stays where it is, and you can save it again.</Text>
                {bookmark.error === 'remove' ? <Text style={styles.saveError} accessibilityRole="alert">couldn’t confirm removal — try again to check.</Text> : null}
                <Pressable onPress={() => { void bookmark.remove(); }} disabled={saving} accessibilityRole="button" accessibilityLabel="remove from saved" style={[styles.unsaveButton, saving && styles.savePillDisabled]}>
                  <Text style={styles.saveLabel}>{saving ? 'removing…' : 'remove from saved'}</Text>
                </Pressable>
                {!bookmark.pendingRemoval ? <Pressable onPress={() => setRemoveSaveScope(null)} accessibilityRole="button" style={styles.savedLinkTarget}>
                  <Text style={styles.savedLink}>keep it</Text>
                </Pressable> : null}
              </View> : <Pressable onPress={() => setRemoveSaveScope(saveScope)} accessibilityRole="button" style={styles.savedLinkTarget}>
                <Text style={styles.savedLink}>remove from saved</Text>
              </Pressable>
            ) : null}

            {quest.handle ? (
              quest.authorId ? (
                <Pressable
                  onPress={() =>
                    router.push({ pathname: '/user/[id]', params: { id: quest.authorId!, handle: quest.handle! } })
                  }
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel={`see @${quest.handle}'s quests`}
                >
                  <Text style={styles.byline}>@{quest.handle}</Text>
                </Pressable>
              ) : (
                <Text style={styles.byline}>@{quest.handle}</Text>
              )
            ) : null}

            {quest.title ? <Text style={styles.title}>{quest.title}</Text> : null}

            {/* The ticket stub: hard corners and a 1px rule, deliberately not softened. */}
            <View style={styles.stampWrap}>
              <StampBlock effort={quest.effort} nerve={quest.nerve} costPence={quest.costPence} ordinal={quest.ordinal} />
              {bookmark.savedAt ? <SaveStamp questId={quest.id} date={new Date(bookmark.savedAt)} /> : null}
            </View>

            {quest.caption ? <Text style={styles.caption}>{quest.caption}</Text> : null}

            {/* Reception is a sentence, not a widget. */}
            <Text style={styles.reception}>{receptionSentence(awesome, couldBeCooler)}</Text>

            {canRate ? (
              <View style={styles.rate}>
                <View style={styles.rateRow}>
                  {(['awesome', 'could_be_cooler'] as RatingValue[]).map((value) => {
                    const active = myRating === value;
                    const label = value === 'awesome' ? 'awesome' : 'could be cooler';
                    return (
                      <Pressable
                        key={value}
                        onPress={() => onRate(value)}
                        style={[styles.rateButton, active && styles.rateButtonActive]}
                        accessibilityRole="button"
                        accessibilityState={{ selected: active }}
                        accessibilityLabel={label}
                      >
                        <Text style={[styles.rateLabel, active && styles.rateLabelActive]}>{label}</Text>
                      </Pressable>
                    );
                  })}
                </View>
                {rateError ? <Text style={styles.saveError}>{rateError}</Text> : null}
              </View>
            ) : null}

            {canRate ? (
              <Pressable onPress={() => setReportScope(saveScope)} hitSlop={8} accessibilityRole="button">
                <Text style={styles.report}>report this quest</Text>
              </Pressable>
            ) : null}
            {uid && uid === quest.authorId ? <DeletePostControl postId={quest.id} authorId={uid} /> : null}
          </View>
        )}
      </ScrollView>

      {showAuth ? <AuthSheet onClose={() => setShowAuth(false)} onAuthed={onAuthed} /> : null}
      {reportScope === saveScope && uid && quest ? (
        <ReportSheet postId={quest.id} reporterId={uid} onClose={() => setReportScope(null)} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  // Both transparent on purpose: the host paints the single bone backdrop and fades it up as
  // the zoom lands. An opaque page here would hide the feed during the flight.
  container: { flex: 1, backgroundColor: 'transparent' },
  page: { flex: 1, backgroundColor: 'transparent' },
  scrollContent: { paddingBottom: space.huge },
  heroWrap: {
    position: 'relative',
    paddingHorizontal: layout.masonryMargin,
  },
  hero: {
    width: '100%',
    borderRadius: layout.radiusPhoto,
    backgroundColor: color.rule,
  },
  // Not `display: none` — the hero must keep its exact geometry while hidden, or the page
  // reflows the moment the zoom overlay hands over and everything below it jumps.
  heroHidden: { opacity: 0 },
  body: {
    paddingHorizontal: layout.pageMargin,
    paddingTop: space.lg,
    gap: space.lg,
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: space.sm,
  },
  actionSpacer: { flex: 1 },
  savePill: {
    height: 48,
    minWidth: 112,
    paddingHorizontal: space.xl,
    borderRadius: layout.radiusPill,
    backgroundColor: color.ink,
    alignItems: 'center',
    justifyContent: 'center',
  },
  savePillDisabled: { opacity: 0.55 },
  saveLabel: { ...type.buttonLabel, color: color.ground },
  secondaryPill: {
    height: 48,
    paddingHorizontal: space.xl,
    borderRadius: layout.radiusPill,
    backgroundColor: color.rule,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 'auto',
  },
  secondaryPillLabel: { ...type.buttonLabel, color: color.ink },
  title: { ...type.detailTitle, color: color.ink },
  stampWrap: { position: 'relative' },
  loadingLine: { ...type.microLabel, color: color.inkMuted },
  caption: { ...type.body, color: color.ink },
  byline: { ...type.secondary, color: color.inkMuted },
  reception: { ...type.secondary, color: color.inkMuted },
  rate: { gap: space.sm },
  rateRow: { flexDirection: 'row', gap: space.sm },
  rateButton: {
    borderWidth: 1,
    borderColor: color.ink,
    borderRadius: layout.radiusButton, // 4px — in-body buttons keep the printed-card corner
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
  },
  rateButtonActive: { backgroundColor: color.ink },
  rateLabel: { ...type.buttonLabel, color: color.ink },
  rateLabelActive: { color: color.ground },
  report: {
    ...type.dataLine,
    color: color.inkMuted,
    textDecorationLine: 'underline',
    marginTop: space.sm,
  },
  saveError: { ...type.secondary, color: color.error },
  savedLinkTarget: { minHeight: 44, alignSelf: 'flex-start', justifyContent: 'center' },
  savedLink: { ...type.dataLine, color: color.inkMuted, textDecorationLine: 'underline' },
  unsave: { gap: space.md, borderTopWidth: 1, borderColor: color.rule, paddingTop: space.lg },
  unsaveTitle: { ...type.listTitle, color: color.ink },
  unsaveBody: { ...type.secondary, color: color.inkMuted },
  unsaveButton: { minHeight: 48, borderRadius: layout.radiusButton, backgroundColor: color.ink, alignItems: 'center', justifyContent: 'center' },
});
