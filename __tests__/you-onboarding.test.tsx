import { act, fireEvent, render, screen } from '@testing-library/react-native';

let mockSession: any = null;
let mockInitializing = false;
const mockHandle = jest.fn();
const mockReplace = jest.fn();
jest.mock('expo-router', () => ({
  useFocusEffect: () => {},
  router: { replace: (...args: any[]) => mockReplace(...args), push: jest.fn() },
  useRouter: () => ({ replace: mockReplace, canGoBack: () => false }),
}));
jest.mock('../lib/auth', () => ({ useSession: () => ({ session: mockSession, initializing: mockInitializing }) }));
jest.mock('../lib/profile', () => ({ fetchMyHandle: (...args: any[]) => mockHandle(...args) }));
jest.mock('../hooks/useUserPosts', () => ({ useUserPosts: () => ({ items: [], status: 'ready' }) }));
jest.mock('../hooks/useSavedQuests', () => ({ useSavedQuests: () => ({ items: [], status: 'idle' }) }));
jest.mock('../components/auth/AuthSheet', () => ({ AuthSheet: ({ onAuthed, onClose }: any) => {
  const { Text, View } = require('react-native');
  return <View><Text>onboarding in progress</Text><Text onPress={onAuthed}>handle claimed</Text><Text onPress={onClose}>cancel onboarding</Text></View>;
} }));
import YouScreen from '../app/you';

beforeEach(() => {
  mockSession = null;
  mockInitializing = false;
  mockHandle.mockReset().mockResolvedValue(null);
  mockReplace.mockClear();
});

it('keeps onboarding mounted after OTP creates a session, until the handle is claimed', async () => {
  const view = render(<YouScreen />);
  expect(screen.getByText('onboarding in progress')).toBeTruthy();
  mockSession = { user: { id: 'new-user' } };
  view.rerender(<YouScreen />);
  await act(async () => {});
  expect(screen.getByText('onboarding in progress')).toBeTruthy();

  mockHandle.mockResolvedValue('new_quester');
  fireEvent.press(screen.getByText('handle claimed'));
  expect(await screen.findByText('@new_quester')).toBeTruthy();
  expect(screen.queryByText('onboarding in progress')).toBeNull();
});

it('does not open a new sign-in flow while a persisted session is restoring', async () => {
  mockInitializing = true;
  const view = render(<YouScreen />);
  expect(screen.queryByText('onboarding in progress')).toBeNull();
  mockSession = { user: { id: 'returning-user' } };
  mockInitializing = false;
  mockHandle.mockResolvedValue('returning_quester');
  view.rerender(<YouScreen />);
  expect(await screen.findByText('@returning_quester')).toBeTruthy();
  expect(screen.queryByText('onboarding in progress')).toBeNull();
});

it('can leave onboarding after verification without a completed handle', async () => {
  const view = render(<YouScreen />);
  mockSession = { user: { id: 'new-user' } };
  view.rerender(<YouScreen />);
  await act(async () => {});
  fireEvent.press(screen.getByText('cancel onboarding'));
  expect(mockReplace).toHaveBeenCalledWith('/');
});

it('ignores a pre-claim handle lookup that resolves after the completed profile lookup', async () => {
  let finishOld!: (handle: null) => void;
  mockHandle.mockImplementationOnce(() => new Promise((resolve) => { finishOld = resolve; }))
    .mockResolvedValue('new_quester');
  const view = render(<YouScreen />);
  mockSession = { user: { id: 'new-user' } };
  view.rerender(<YouScreen />);
  fireEvent.press(screen.getByText('handle claimed'));
  expect(await screen.findByText('@new_quester')).toBeTruthy();
  await act(async () => { finishOld(null); });
  expect(screen.getByText('@new_quester')).toBeTruthy();
});
