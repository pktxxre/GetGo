import { render, screen, fireEvent } from '@testing-library/react-native';

// The stranger's path through the "you" door: the auth sheet opens *named for the door* (the
// optional AuthSheet `title`), and a successful sign-in lands them where they meant to go. The
// main front-door suite stubs AuthSheet to null, so this flow was otherwise unreachable.
const mockPush = jest.fn();
jest.mock('expo-router', () => ({
  useRouter: () => ({ replace: jest.fn(), back: jest.fn(), canGoBack: () => false }),
  router: { push: (...a: any[]) => mockPush(...a), replace: jest.fn() },
  useFocusEffect: () => {},
}));

jest.mock('../lib/auth', () => ({ useSession: () => ({ session: null }) }));

// A stand-in that surfaces the title it was given and exposes both exits.
jest.mock('../components/auth/AuthSheet', () => ({
  AuthSheet: ({ title, onAuthed, onClose }: any) => {
    const { View, Text } = require('react-native');
    return (
      <View>
        <Text>{`SHEET: ${title}`}</Text>
        <Text onPress={onAuthed}>AUTHED</Text>
        <Text onPress={onClose}>CLOSE</Text>
      </View>
    );
  },
}));

jest.mock('../hooks/useFeed', () => ({
  useFeed: () => ({ items: [], status: 'ready', reload: jest.fn(), refresh: jest.fn() }),
}));
jest.mock('../hooks/useNearby', () => ({ useNearby: () => ({ items: [], status: 'idle', reload: jest.fn() }) }));
jest.mock('../hooks/useDelayedLoading', () => ({ useDelayedLoading: (v: boolean) => v }));

import QuestList from '../app/index';

beforeEach(() => mockPush.mockClear());

describe('front door → "you" for a stranger', () => {
  it('opens the auth sheet named for the door, and a sign-in lands on /you', () => {
    render(<QuestList />);
    fireEvent.press(screen.getByLabelText('you'));
    expect(screen.getByText('SHEET: open your log')).toBeTruthy();
    expect(mockPush).not.toHaveBeenCalled();

    fireEvent.press(screen.getByText('AUTHED'));
    expect(mockPush).toHaveBeenCalledWith('/you');
    expect(screen.queryByText(/^SHEET:/)).toBeNull();
  });

  it('closing the sheet stays on the front door without navigating', () => {
    render(<QuestList />);
    fireEvent.press(screen.getByLabelText('you'));
    fireEvent.press(screen.getByText('CLOSE'));
    expect(screen.queryByText(/^SHEET:/)).toBeNull();
    expect(mockPush).not.toHaveBeenCalled();
  });
});
