import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { color, layout, space, type } from '../../theme/tokens';

export type NavKey = 'home' | 'post' | 'you';

/** Chip height. Exported so scrolling screens can clear the nav without restating the number. */
export const NAV_CHIP_HEIGHT = 46;

type Props = {
  active?: NavKey;
  onPress: (key: NavKey) => void;
};

const ITEMS: { key: NavKey; label: string }[] = [
  { key: 'home', label: 'home' },
  { key: 'post', label: 'post' },
  { key: 'you', label: 'you' },
];

/**
 * The floating nav, copied in placement and shape from the Pinterest reference: three separate
 * rounded chips that hover over the scrolling grid near the bottom of the screen, rather than a
 * full-width docked tab bar.
 *
 * ⚠️ Two DESIGN.md departures, both deliberate and owner-approved:
 *   1. DESIGN.md "Deleted on purpose" removes the five-tab bar on web (four of five tabs are
 *      locked doors to a cold visitor). This nav ships on web AND native (Decisions Log,
 *      2026-12-05): it carries three doors, not five, and none of them is locked: a stranger
 *      tapping `post` or `you` meets the auth sheet at the moment of intent, which is the shape
 *      the product already uses for `save it`. It is also web's only way to post.
 *   2. "Nothing is a pill" is relaxed for *floating chrome only*. A pill that hovers over
 *      photographs reads as chrome and stays out of the way; a 4px rectangle there reads as a
 *      piece of the page that has come loose. In-body buttons are still 4px.
 *
 * Labels, no icons — DESIGN.md's "icon count on the quest list: zero" survives intact, and the
 * three words are more legible at this size than three glyphs would be.
 */
export function BottomNav({ active, onPress }: Props) {
  const insets = useSafeAreaInsets();

  return (
    <View
      style={[styles.bar, { bottom: Math.max(insets.bottom, space.md) + space.sm }]}
      // box-none: the bar itself never eats a tap meant for the grid behind it; only the chips do.
      pointerEvents="box-none"
      accessibilityRole="tablist"
    >
      {ITEMS.map((item) => {
        const isActive = item.key === active;
        return (
          <Pressable
            key={item.key}
            onPress={() => onPress(item.key)}
            style={styles.chip}
            hitSlop={{ top: 8, bottom: 8, left: 4, right: 4 }}
            accessibilityRole="tab"
            accessibilityState={{ selected: isActive }}
            aria-selected={isActive}
            accessibilityLabel={item.label}
          >
            <Text style={[styles.label, isActive && styles.labelActive]}>{item.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    position: 'absolute',
    left: 0,
    right: 0,
    flexDirection: 'row',
    justifyContent: 'center',
    gap: space.sm,
  },
  chip: {
    minWidth: 92,
    height: NAV_CHIP_HEIGHT,
    paddingHorizontal: space.lg,
    borderRadius: layout.radiusPill,
    backgroundColor: color.ink,
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: {
    ...type.buttonLabel,
    // Inactive reads as present-but-recessed. Dimming the bone label inside the ink chip keeps
    // the whole bar one object; giving inactive chips a different fill would make three.
    color: 'rgba(243, 238, 228, 0.55)',
  },
  labelActive: {
    color: color.ground,
  },
});
