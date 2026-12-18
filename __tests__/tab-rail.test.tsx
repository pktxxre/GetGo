import { Animated } from 'react-native';
import { render, screen, fireEvent } from '@testing-library/react-native';
import { TabRail } from '../components/feed/TabRail';

const TABS = ['what’s new', 'popular', 'nearby'] as const;

function setup(pageWidth: number, onSelect = jest.fn()) {
  const scrollX = new Animated.Value(0);
  render(
    <TabRail tabs={TABS} activeIndex={0} onSelect={onSelect} scrollX={scrollX} pageWidth={pageWidth} />,
  );
  return { onSelect };
}

describe('TabRail', () => {
  it('renders every label', () => {
    setup(390);
    TABS.forEach((t) => expect(screen.getByText(t)).toBeTruthy());
  });

  it('reports the index of the tapped label, not its text', () => {
    const { onSelect } = setup(390);
    fireEvent.press(screen.getByText('nearby'));
    expect(onSelect).toHaveBeenCalledWith(2);
  });

  // The rail renders before the pager has been measured. An interpolate() whose inputRange is
  // [0, 0, 0] throws ("inputRange must be monotonically non-decreasing"), so the underline has
  // to stay inert until a real width arrives — this is the first-paint crash guard.
  it('survives a zero page width (first paint, before the pager is measured)', () => {
    expect(() => setup(0)).not.toThrow();
    expect(screen.getByText('popular')).toBeTruthy();
  });
});
