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
let mockResumeUid: string | undefined;
jest.mock('../components/auth/AuthSheet', () => ({ AuthSheet: ({ onAuthed, onClose, resumeUid }: any) => {
  const { Text, View } = require('react-native');
  mockResumeUid = resumeUid;
  return <View><Text>onboarding in progress</Text><Text onPress={onAuthed}>handle claimed</Text><Text onPress={onClose}>cancel onboarding</Text></View>;
} }));
import YouScreen from '../app/you';

beforeEach(() => {
  mockSession = null;
  mockInitializing = false;
  mockHandle.mockReset().mockResolvedValue(null);
  mockReplace.mockClear();
  mockResumeUid = undefined;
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

describe('cold/restored session with unfinished onboarding', () => {
  it('offers an explicit handle resume for a readable null handle, scoped to the session', async () => {
    mockSession = { user: { id: 'restored-user' } };
    render(<YouScreen />);
    expect(await screen.findByText('pick your handle')).toBeTruthy();
    expect(mockHandle).toHaveBeenCalledWith('restored-user');
    // Not a fresh sign-in flow: nothing opens until the viewer asks.
    expect(screen.queryByText('onboarding in progress')).toBeNull();

    fireEvent.press(screen.getByText('pick your handle'));
    expect(screen.getByText('onboarding in progress')).toBeTruthy();
    expect(mockResumeUid).toBe('restored-user');

    mockHandle.mockResolvedValue('resumed_quester');
    fireEvent.press(screen.getByText('handle claimed'));
    expect(await screen.findByText('@resumed_quester')).toBeTruthy();
    expect(screen.queryByText('pick your handle')).toBeNull();
  });

  it('closing the resumed sheet stays on the log instead of leaving the screen', async () => {
    mockSession = { user: { id: 'restored-user' } };
    render(<YouScreen />);
    fireEvent.press(await screen.findByText('pick your handle'));
    fireEvent.press(screen.getByText('cancel onboarding'));
    expect(mockReplace).not.toHaveBeenCalled();
    expect(screen.getByText('pick your handle')).toBeTruthy();
  });

  it('surfaces a failed profile read with an explicit retry instead of swallowing it', async () => {
    mockSession = { user: { id: 'restored-user' } };
    mockHandle.mockRejectedValueOnce(new Error('503'));
    render(<YouScreen />);
    expect(await screen.findByText('couldn’t load your profile.')).toBeTruthy();
    // A failure is not an unclaimed handle, and nothing retries on its own.
    expect(screen.queryByText('pick your handle')).toBeNull();
    await act(async () => {});
    expect(mockHandle).toHaveBeenCalledTimes(1);

    mockHandle.mockResolvedValue('returning_quester');
    fireEvent.press(screen.getByLabelText('retry profile'));
    expect(await screen.findByText('@returning_quester')).toBeTruthy();
    expect(mockHandle).toHaveBeenCalledTimes(2);
    expect(screen.queryByText('couldn’t load your profile.')).toBeNull();
  });

  it('drops one account’s missing-handle prompt and resume sheet when the session changes', async () => {
    mockSession = { user: { id: 'first-user' } };
    const view = render(<YouScreen />);
    fireEvent.press(await screen.findByText('pick your handle'));
    expect(screen.getByText('onboarding in progress')).toBeTruthy();

    let finishSecond!: (h: string) => void;
    mockHandle.mockImplementationOnce(() => new Promise((resolve) => { finishSecond = resolve; }));
    mockSession = { user: { id: 'second-user' } };
    view.rerender(<YouScreen />);
    expect(screen.queryByText('onboarding in progress')).toBeNull();
    expect(screen.queryByText('pick your handle')).toBeNull();
    await act(async () => { finishSecond('second_quester'); });
    expect(screen.getByText('@second_quester')).toBeTruthy();
  });
});
