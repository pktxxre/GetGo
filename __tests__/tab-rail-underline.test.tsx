import { Animated, ScrollView, StyleSheet } from 'react-native';
import { render, screen, fireEvent } from '@testing-library/react-native';
import { TabRail } from '../components/feed/TabRail';

let mockReduced = false;
jest.mock('../hooks/useReducedMotion', () => ({ useReducedMotion: () => mockReduced }));

beforeEach(() => {
  mockReduced = false;
});

// The underline is drawn from measured label geometry, so it must stay hidden until EVERY label
// has reported a layout — a bar drawn from partial measurements jumps on the next pass.
const TABS = ['what’s new', 'popular', 'nearby'] as const;

const renderRail = (activeIndex = 0) =>
  render(
    <TabRail
      tabs={TABS}
      activeIndex={activeIndex}
      onSelect={jest.fn()}
      scrollX={new Animated.Value(0)}
      pageWidth={390}
    />,
  );

/** The rail's single underline: the 3pt-tall, 1pt-wide host view. */
const underlineOpacity = () => {
  const hosts = screen.UNSAFE_root.findAll((n) => {
    if (typeof n.type !== 'string') return false;
    const s = StyleSheet.flatten(n.props.style);
    return s?.height === 3 && s?.width === 1;
  });
  expect(hosts).toHaveLength(1);
  return StyleSheet.flatten(hosts[0].props.style).opacity;
};

const layoutTab = (name: string, x: number, width: number) =>
  fireEvent(screen.getByRole('tab', { name }), 'layout', {
    nativeEvent: { layout: { x, y: 0, width, height: 20 } },
  });

const selected = (name: string) => screen.getByRole('tab', { name }).props.accessibilityState?.selected;

describe('TabRail underline', () => {
  it('stays hidden until every label is measured, then appears', () => {
    renderRail();
    expect(underlineOpacity()).toBe(0);

    layoutTab('what’s new', 0, 80);
    expect(underlineOpacity()).toBe(0);
    layoutTab('popular', 104, 60);
    expect(underlineOpacity()).toBe(0); // two of three is still partial

    layoutTab('nearby', 188, 56);
    expect(underlineOpacity()).toBe(1);
  });
});

describe('TabRail selection', () => {
  it.each([false, true])('honours reduced motion (%s) when bringing the selected tab into view', (reduced) => {
    mockReduced = reduced;
    renderRail(2);
    const scrollTo = jest.spyOn(screen.UNSAFE_getByType(ScrollView).instance, 'scrollTo');
    try {
      layoutTab('nearby', 188, 56);
      expect(scrollTo).toHaveBeenLastCalledWith({ x: 156, animated: !reduced });
    } finally {
      scrollTo.mockRestore();
    }
  });

  it('marks only the active tab selected', () => {
    renderRail(0);
    expect(selected('what’s new')).toBe(true);
    expect(selected('popular')).toBe(false);
    expect(selected('nearby')).toBe(false);
  });

  it('follows activeIndex when it changes', () => {
    const scrollX = new Animated.Value(0);
    const { rerender } = render(
      <TabRail tabs={TABS} activeIndex={0} onSelect={jest.fn()} scrollX={scrollX} pageWidth={390} />,
    );
    rerender(<TabRail tabs={TABS} activeIndex={2} onSelect={jest.fn()} scrollX={scrollX} pageWidth={390} />);
    expect(selected('nearby')).toBe(true);
    expect(selected('what’s new')).toBe(false);
    expect(selected('popular')).toBe(false);
  });
});
