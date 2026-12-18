import { render, screen, fireEvent } from '@testing-library/react-native';
import { BottomNav } from '../components/shell/BottomNav';

// The floating three-door nav. Its routing decisions live in the screens that host it (see
// front-door.test); this locks the component's own contract: one press reports one key, and
// exactly the active door is announced as selected to assistive tech.
describe('BottomNav', () => {
  it('marks only the active door as selected, and none when no door is active', () => {
    const { rerender } = render(<BottomNav active="you" onPress={jest.fn()} />);
    expect(screen.getByLabelText('you').props.accessibilityState).toEqual({ selected: true });
    expect(screen.getByLabelText('home').props.accessibilityState).toEqual({ selected: false });
    expect(screen.getByLabelText('post').props.accessibilityState).toEqual({ selected: false });

    rerender(<BottomNav onPress={jest.fn()} />);
    (['home', 'post', 'you'] as const).forEach((k) =>
      expect(screen.getByLabelText(k).props.accessibilityState).toEqual({ selected: false }),
    );
  });

  it('reports the key of the pressed door, once per press', () => {
    const onPress = jest.fn();
    render(<BottomNav active="home" onPress={onPress} />);
    fireEvent.press(screen.getByLabelText('post'));
    fireEvent.press(screen.getByLabelText('you'));
    expect(onPress.mock.calls).toEqual([['post'], ['you']]);
  });
});
