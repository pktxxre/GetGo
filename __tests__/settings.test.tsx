import { act, render, screen, fireEvent, waitFor } from '@testing-library/react-native';

// The screen's wiring is under test: which controls it shows, and that sign-out / delete fire
// the right calls and navigate. The RPC/teardown itself is account.test + pgTAP's job.
const mockReplace = jest.fn();
const mockPush = jest.fn();
jest.mock('expo-router', () => ({
  router: { replace: (...a: any[]) => mockReplace(...a), push: (...a: any[]) => mockPush(...a) },
  useRouter: () => ({ replace: mockReplace, push: mockPush, back: jest.fn(), canGoBack: () => false }),
}));

const mockContactSupport = jest.fn();
jest.mock('../lib/support', () => ({
  contactSupport: (...a: any[]) => mockContactSupport(...a),
  SUPPORT_EMAIL: 'hello@getgo.app',
}));

let mockSession: any;
let mockInitializing = false;
const mockSignOut = jest.fn().mockResolvedValue(undefined);
jest.mock('../lib/auth', () => ({ useSession: () => ({ session: mockSession, initializing: mockInitializing, signOut: mockSignOut }) }));

const mockFetchHandle = jest.fn();
jest.mock('../lib/profile', () => ({ fetchMyHandle: (...args: unknown[]) => mockFetchHandle(...args) }));

const mockDeleteAccount = jest.fn().mockResolvedValue(undefined);
jest.mock('../lib/account', () => ({ deleteAccount: (...a: any[]) => mockDeleteAccount(...a) }));

let mockResumeUid: string | undefined;
jest.mock('../components/auth/AuthSheet', () => ({ AuthSheet: ({ onAuthed, onClose, resumeUid }: any) => {
  const { Text, View } = require('react-native');
  mockResumeUid = resumeUid;
  return <View><Text>resume sheet</Text><Text onPress={onAuthed}>handle claimed</Text><Text onPress={onClose}>close sheet</Text></View>;
} }));

import SettingsScreen from '../app/settings';

beforeEach(() => {
  mockSession = { user: { id: 'u1', email: 'me@example.com' } };
  mockInitializing = false;
  mockFetchHandle.mockReset().mockResolvedValue('scenic_route');
  mockReplace.mockClear();
  mockPush.mockClear();
  mockContactSupport.mockClear();
  mockSignOut.mockReset().mockResolvedValue(undefined);
  mockDeleteAccount.mockClear().mockResolvedValue(undefined);
});

describe('SettingsScreen', () => {
  it('shows the signed-in identity (handle + email)', async () => {
    render(<SettingsScreen />);
    expect(await screen.findByText('@scenic_route')).toBeTruthy();
    expect(screen.getByText('me@example.com')).toBeTruthy();
  });

  it('signs out and returns to the feed', async () => {
    render(<SettingsScreen />);
    fireEvent.press(screen.getByText('sign out'));
    await waitFor(() => expect(mockSignOut).toHaveBeenCalled());
    expect(mockReplace).toHaveBeenCalledWith('/');
  });

  it('keeps a failed sign-out inline and allows an explicit retry without claiming success', async () => {
    mockSignOut.mockRejectedValueOnce(new Error('offline'));
    render(<SettingsScreen />);
    fireEvent.press(screen.getByLabelText('sign out'));
    expect(await screen.findByText('couldn’t sign out — give it another go.')).toBeTruthy();
    expect(mockReplace).not.toHaveBeenCalled();
    expect(screen.getByText('me@example.com')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('sign out'));
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/'));
    expect(mockSignOut).toHaveBeenCalledTimes(2);
    expect(screen.queryByText('couldn’t sign out — give it another go.')).toBeNull();
  });

  it('coalesces sign-out taps and excludes account deletion while sign-out is pending', async () => {
    let finish!: () => void;
    mockSignOut.mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; }));
    render(<SettingsScreen />);
    fireEvent.press(screen.getByText('delete account'));
    act(() => {
      fireEvent.press(screen.getByLabelText('sign out'));
      fireEvent.press(screen.getByLabelText('sign out'));
      fireEvent.press(screen.getByLabelText('delete my account for good'));
    });
    expect(mockSignOut).toHaveBeenCalledTimes(1);
    expect(mockDeleteAccount).not.toHaveBeenCalled();
    expect(screen.getByText('signing out…')).toBeTruthy();
    await act(async () => finish());
    expect(mockReplace).toHaveBeenCalledWith('/');
  });

  it.each(['success', 'failure'] as const)('a late sign-out %s cannot navigate or show an error on another account', async (outcome) => {
    let finish!: () => void;
    let reject!: (error: Error) => void;
    mockSignOut.mockImplementationOnce(() => new Promise<void>((resolve, no) => { finish = resolve; reject = no; }));
    const view = render(<SettingsScreen />);
    await screen.findByText('@scenic_route');
    fireEvent.press(screen.getByText('delete account'));
    fireEvent.press(screen.getByLabelText('sign out'));
    mockSession = { user: { id: 'u2', email: 'other@example.com' } };
    mockFetchHandle.mockResolvedValueOnce('new_handle');
    view.rerender(<SettingsScreen />);
    expect(screen.queryByText('@scenic_route')).toBeNull();
    expect(screen.queryByText('delete your account?')).toBeNull();
    expect(await screen.findByText('@new_handle')).toBeTruthy();
    await act(async () => { if (outcome === 'success') finish(); else reject(new Error('old operation')); });
    expect(mockReplace).not.toHaveBeenCalled();
    expect(screen.queryByText('couldn’t sign out — give it another go.')).toBeNull();
    expect(screen.getByText('other@example.com')).toBeTruthy();
  });

  it('does not navigate after leaving settings while sign-out is pending', async () => {
    let finish!: () => void;
    mockSignOut.mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; }));
    const view = render(<SettingsScreen />);
    fireEvent.press(screen.getByLabelText('sign out'));
    view.unmount();
    await act(async () => finish());
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it('waits for cold-start auth restoration without redirecting or querying a temporary identity', async () => {
    mockSession = null;
    mockInitializing = true;
    const view = render(<SettingsScreen />);
    expect(mockReplace).not.toHaveBeenCalled();
    expect(mockFetchHandle).not.toHaveBeenCalled();
    mockSession = { user: { id: 'u1', email: 'me@example.com' } };
    mockInitializing = false;
    view.rerender(<SettingsScreen />);
    expect(await screen.findByText('@scenic_route')).toBeTruthy();
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it('delete is behind a confirm — one tap only reveals the warning, it does not delete', () => {
    render(<SettingsScreen />);
    fireEvent.press(screen.getByText('delete account'));
    expect(screen.getByText('delete your account?')).toBeTruthy();
    expect(mockDeleteAccount).not.toHaveBeenCalled();
  });

  it('confirming deletes the account and returns to the feed', async () => {
    render(<SettingsScreen />);
    fireEvent.press(screen.getByText('delete account'));
    fireEvent.press(screen.getByText('delete it for good'));
    await waitFor(() => expect(mockDeleteAccount).toHaveBeenCalled());
    expect(mockReplace).toHaveBeenCalledWith('/');
  });

  it('"keep it" backs out of the confirm without deleting', () => {
    render(<SettingsScreen />);
    fireEvent.press(screen.getByText('delete account'));
    fireEvent.press(screen.getByText('keep it'));
    expect(screen.queryByText('delete your account?')).toBeNull();
    expect(mockDeleteAccount).not.toHaveBeenCalled();
  });

  it('a failed delete surfaces inline and keeps you signed in (no navigation)', async () => {
    mockDeleteAccount.mockRejectedValue(new Error('nope'));
    render(<SettingsScreen />);
    fireEvent.press(screen.getByText('delete account'));
    fireEvent.press(screen.getByText('delete it for good'));
    expect(await screen.findByText(/couldn’t delete your account/)).toBeTruthy();
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it('signed-out (cold deep link) is bounced to the feed', () => {
    mockSession = null;
    render(<SettingsScreen />);
    expect(mockReplace).toHaveBeenCalledWith('/');
  });

  it('links to the community guidelines (Guideline 1.2 policy)', () => {
    render(<SettingsScreen />);
    fireEvent.press(screen.getByText('community guidelines'));
    expect(mockPush).toHaveBeenCalledWith('/guidelines');
  });

  it('opens the owner’s blocked account management', () => {
    render(<SettingsScreen />);
    fireEvent.press(screen.getByText('blocked accounts'));
    expect(mockPush).toHaveBeenCalledWith('/blocked');
  });

  // App Store Connect needs a reachable privacy policy URL; the in-app door to it is this link.
  it('links to the privacy policy', () => {
    render(<SettingsScreen />);
    fireEvent.press(screen.getByText('privacy'));
    expect(mockPush).toHaveBeenCalledWith('/privacy');
  });

  it('contact us opens the published support contact', () => {
    render(<SettingsScreen />);
    fireEvent.press(screen.getByText('contact us'));
    expect(mockContactSupport).toHaveBeenCalled();
  });
});

describe('SettingsScreen — profile read states', () => {
  it('reads the handle for exactly the session account', async () => {
    render(<SettingsScreen />);
    await screen.findByText('@scenic_route');
    expect(mockFetchHandle).toHaveBeenCalledWith('u1');
  });

  it('offers to pick a handle for a readable null, resuming in place and showing it after', async () => {
    mockFetchHandle.mockResolvedValueOnce(null).mockResolvedValue('late_bloomer');
    render(<SettingsScreen />);
    fireEvent.press(await screen.findByText('pick your handle'));
    expect(screen.getByText('resume sheet')).toBeTruthy();
    expect(mockResumeUid).toBe('u1');
    fireEvent.press(screen.getByText('handle claimed'));
    expect(await screen.findByText('@late_bloomer')).toBeTruthy();
    expect(screen.queryByText('pick your handle')).toBeNull();
  });

  it('closing the resume sheet returns to settings unchanged', async () => {
    mockFetchHandle.mockResolvedValue(null);
    render(<SettingsScreen />);
    fireEvent.press(await screen.findByText('pick your handle'));
    fireEvent.press(screen.getByText('close sheet'));
    expect(screen.getByText('pick your handle')).toBeTruthy();
    expect(screen.getByLabelText('sign out')).toBeTruthy();
    expect(mockFetchHandle).toHaveBeenCalledTimes(1);
  });

  it('a failed read is an explicit retry, not a missing handle', async () => {
    mockFetchHandle.mockRejectedValueOnce(new Error('500'));
    render(<SettingsScreen />);
    expect(await screen.findByText('couldn’t load your profile.')).toBeTruthy();
    expect(screen.queryByText('pick your handle')).toBeNull();
    await act(async () => {});
    expect(mockFetchHandle).toHaveBeenCalledTimes(1);
    fireEvent.press(screen.getByLabelText('retry profile'));
    expect(await screen.findByText('@scenic_route')).toBeTruthy();
    expect(mockFetchHandle).toHaveBeenCalledTimes(2);
  });

  it('drops a pending read when the account changes', async () => {
    let finishOld!: (h: string) => void;
    mockFetchHandle.mockImplementationOnce(() => new Promise((r) => { finishOld = r; }));
    const view = render(<SettingsScreen />);
    mockSession = { user: { id: 'u2', email: 'other@example.com' } };
    mockFetchHandle.mockResolvedValue('other_one');
    view.rerender(<SettingsScreen />);
    expect(await screen.findByText('@other_one')).toBeTruthy();
    await act(async () => { finishOld('scenic_route'); });
    expect(screen.queryByText('@scenic_route')).toBeNull();
  });
});
