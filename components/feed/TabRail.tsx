import { useEffect, useRef, useState } from 'react';
import { Animated, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { color, layout, space, type } from '../../theme/tokens';
import { useReducedMotion } from '../../hooks/useReducedMotion';

type Measure = { x: number; width: number };

type Props = {
  tabs: readonly string[];
  activeIndex: number;
  onSelect: (index: number) => void;
  /** Horizontal offset of the feed pager, in pixels. Drives the underline. */
  scrollX: Animated.Value;
  /** Width of one pager page, so scrollX can be read as a fractional tab index. */
  pageWidth: number;
};

/**
 * The front door's tabs — a horizontally scrollable rail of words with a sliding underline
 * (DESIGN.md → Motion: "the underline slides 200ms. The grid itself hard-cuts").
 *
 * The underline is driven by the *pager's* scroll offset rather than by the selected index, so
 * it tracks the finger continuously through a swipe instead of snapping when the gesture ends.
 * That is the whole feel of the Pinterest tab bar: the mark is attached to the drag.
 *
 * Each label is measured with onLayout, so the underline is exactly as wide as its word and
 * interpolates between real measured positions — a fixed-width indicator under variable-width
 * words drifts off-centre as the labels change length.
 */
export function TabRail({ tabs, activeIndex, onSelect, scrollX, pageWidth }: Props) {
  const [measures, setMeasures] = useState<Record<number, Measure>>({});
  const railRef = useRef<ScrollView>(null);
  const reduced = useReducedMotion();

  const ready = tabs.every((_, i) => measures[i]) && pageWidth > 0;

  // Keep the active label on screen. A rail wider than the viewport can otherwise leave the
  // selected tab scrolled off, which reads as "nothing is selected".
  useEffect(() => {
    const m = measures[activeIndex];
    if (!m) return;
    railRef.current?.scrollTo({ x: Math.max(0, m.x - space.xxl), animated: !reduced });
  }, [activeIndex, measures, reduced]);

  // scrollX / pageWidth is a fractional tab index; map it onto measured label geometry.
  //
  // The underline is a 1pt bar that is translated and *scaled*, never resized: the native
  // animated driver supports transforms only — animating `width` throws "Style property
  // 'width' is not supported by native animated module". Because the bar is 1pt wide, scaleX
  // reads directly as the target width in points, and scaling about its own centre means the
  // translate target is the label's centre rather than its left edge.
  const inputRange = tabs.map((_, i) => i * pageWidth);
  const underlineStyle = ready
    ? {
        opacity: 1,
        transform: [
          {
            translateX: scrollX.interpolate({
              inputRange,
              outputRange: tabs.map((_, i) => measures[i].x + measures[i].width / 2),
              extrapolate: 'clamp' as const,
            }),
          },
          {
            scaleX: scrollX.interpolate({
              inputRange,
              outputRange: tabs.map((_, i) => measures[i].width),
              extrapolate: 'clamp' as const,
            }),
          },
        ],
      }
    : // Hidden until every label has been measured — a bar drawn from partial measurements
      // would jump into place on the next layout pass.
      { opacity: 0, transform: [{ translateX: 0 }, { scaleX: 1 }] };

  return (
    <ScrollView
      ref={railRef}
      horizontal
      showsHorizontalScrollIndicator={false}
      // A horizontal ScrollView in a flex column will grow to eat all the remaining height,
      // which shunts the pager below it off the bottom of the screen. It must be told to size
      // to its content instead.
      style={styles.railBox}
      contentContainerStyle={styles.rail}
      // A tab tap lands on the first touch even if a keyboard is up elsewhere.
      keyboardShouldPersistTaps="handled"
    >
      <View>
        <View style={styles.row} accessibilityRole="tablist">
          {tabs.map((tab, i) => (
            <Pressable
              key={tab}
              onPress={() => onSelect(i)}
              hitSlop={{ top: 12, bottom: 12, left: 6, right: 6 }}
              accessibilityRole="tab"
              accessibilityState={{ selected: i === activeIndex }}
              aria-selected={i === activeIndex}
              accessibilityLabel={tab}
              onLayout={(e) => {
                const { x, width } = e.nativeEvent.layout;
                setMeasures((prev) =>
                  prev[i]?.x === x && prev[i]?.width === width ? prev : { ...prev, [i]: { x, width } },
                );
              }}
            >
              <Text style={[styles.label, i === activeIndex && styles.labelActive]}>{tab}</Text>
            </Pressable>
          ))}
        </View>
        {/* One underline for the whole rail, moved — not one per tab, faded. A crossfade
            between four static underlines reads as lag; a single moving mark reads as direct. */}
        <Animated.View style={[styles.underline, underlineStyle]} />
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  railBox: {
    flexGrow: 0,
    flexShrink: 0,
  },
  rail: {
    paddingHorizontal: layout.masonryMargin,
  },
  row: {
    flexDirection: 'row',
    gap: space.xl,
  },
  label: {
    ...type.tabLabel,
    color: color.inkMuted,
    paddingBottom: space.sm,
  },
  labelActive: {
    color: color.ink,
  },
  underline: {
    height: 3,
    width: 1, // scaled, not resized — see underlineStyle
    backgroundColor: color.brand, // 2px green underline → 3px, still the brand's one job
  },
});
