import { useRef } from 'react';
import { Animated, Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { color, layout, motion, space, type } from '../../theme/tokens';
import type { FeedItem } from '../../lib/feed';
import { ordinalize } from '../../lib/format';
import { GradedImage } from '../GradedImage';
import { useReducedMotion } from '../../hooks/useReducedMotion';

/** How long a tap waits for the photo's rect before opening without the zoom. */
const MEASURE_TIMEOUT_MS = 150;

/**
 * One masonry tile: photo → caption → mono fact line.
 *
 * Geometry follows the Pinterest reference the owner supplied: the photograph is the tile,
 * corners softened to `radiusPhoto`, text tucked directly underneath with no card, no border
 * and no shadow. DESIGN.md's "surface is lighter than ground, so there are no drop shadows"
 * still holds — a tile is still lit paper, it just has rounded corners now.
 *
 * The caption is the sell, not metadata — full ink, never muted. It IS clamped to two lines
 * here (DESIGN.md said "never truncated below two lines"; two lines is that floor, and the
 * grid only stays scannable if tiles don't grow unboundedly on one long caption).
 *
 * The fact line is `<ORDINAL> · <NEIGHBOURHOOD>`, ordinal in red — the one fact Pinterest
 * structurally cannot show, and the reason this grid isn't just a prettier Pinterest.
 */
export function QuestTile({ item }: { item: FeedItem }) {
  const router = useRouter();

  // The quest sheet opens by flying a copy of this photograph from where it sits in the grid
  // out to full size, so the tile has to hand over its on-screen rect at press time.
  // `measureInWindow` is asynchronous, so navigation happens in its callback — and navigates
  // anyway if the measurement fails, because a missing rect costs the zoom, not the quest.
  const photoRef = useRef<View>(null);
  const open = () => {
    const go = (rect?: { x: number; y: number; width: number; height: number }) =>
      router.push({
        pathname: '/quest/[id]',
        params: rect
          ? { id: item.id, ox: rect.x, oy: rect.y, ow: rect.width, oh: rect.height }
          : { id: item.id },
      });

    if (!photoRef.current) {
      go();
      return;
    }
    // A measurement that never reports back (detached view, dropped callback) must not swallow
    // the tap: after a beat, open without the zoom. Whichever path lands first wins.
    let done = false;
    const once = (rect?: { x: number; y: number; width: number; height: number }) => {
      if (done) return;
      done = true;
      clearTimeout(fallback);
      go(rect);
    };
    const fallback = setTimeout(() => once(), MEASURE_TIMEOUT_MS);
    photoRef.current.measureInWindow((x, y, width, height) => {
      once(width > 0 && height > 0 ? { x, y, width, height } : undefined);
    });
  };

  // Pinterest depresses a tile under the finger. Scale only, ~90ms (half the 180ms micro
  // budget), no spring — DESIGN.md bans bounce; this is a press acknowledgement, not a flourish.
  const scale = useRef(new Animated.Value(1)).current;
  const reduced = useReducedMotion();
  const press = (to: number) => {
    if (reduced) return; // reduce motion: the tap still opens the quest, the tile just doesn't dip
    Animated.timing(scale, {
      toValue: to,
      duration: motion.micro * 0.5,
      useNativeDriver: true,
    }).start();
  };

  return (
    <Animated.View style={{ transform: [{ scale }] }}>
      <Pressable
        style={styles.tile}
        onPress={open}
        onPressIn={() => press(0.97)}
        onPressOut={() => press(1)}
        accessibilityRole="button"
        accessibilityLabel={item.caption ?? 'open quest'}
      >
        {/* `collapsable={false}` keeps this a real native view so it can be measured — RN
            flattens single-child wrappers away otherwise and the ref resolves to null. */}
        <View ref={photoRef} collapsable={false}>
          {item.photo ? (
            <GradedImage
              source={{ uri: item.photo.uri }}
              style={[styles.photo, { aspectRatio: item.photo.aspectRatio }]}
              // The photo IS the content; describe it by its caption for screen readers.
              accessibilityRole="image"
              accessibilityLabel={item.caption ?? undefined}
            />
          ) : (
            <View style={[styles.photo, styles.photoMissing]} />
          )}
        </View>

        <View style={styles.meta}>
          {item.caption ? (
            <Text style={styles.caption} numberOfLines={2}>
              {item.caption}
            </Text>
          ) : null}

          <Text style={styles.fact} numberOfLines={1}>
            {item.ordinal != null ? <Text style={styles.ordinal}>{ordinalize(item.ordinal)}</Text> : null}
            {item.ordinal != null && item.neighbourhood ? <Text style={styles.sep}>{'  ·  '}</Text> : null}
            {item.neighbourhood ? <Text style={styles.place}>{item.neighbourhood.toUpperCase()}</Text> : null}
          </Text>
        </View>
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  tile: {
    gap: space.sm,
  },
  photo: {
    width: '100%',
    borderRadius: layout.radiusPhoto,
    backgroundColor: color.rule, // bone fill shows while the image loads — no shimmer
  },
  photoMissing: {
    aspectRatio: 0.8,
  },
  // Pinterest insets its tile text a few points from the photo edge rather than flushing it,
  // so the rounded corner doesn't leave the first glyph hanging in space.
  meta: {
    paddingHorizontal: space.xs,
    gap: space.xs,
  },
  caption: {
    ...type.tileTitle,
    color: color.ink, // full ink — never muted (DESIGN.md: the caption carries the surprise)
  },
  fact: {
    ...type.dataLine,
    fontVariant: ['tabular-nums'],
  },
  ordinal: {
    ...type.dataLine,
    color: color.mark, // red — rarity only, the one fact the grid makes comparable
  },
  sep: {
    ...type.dataLine,
    color: color.inkMuted,
  },
  place: {
    ...type.dataLine,
    color: color.inkMuted,
  },
});
