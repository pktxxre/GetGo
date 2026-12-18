import { act, render, screen, fireEvent, waitFor } from '@testing-library/react-native';

const mockSendCode = jest.fn().mockResolvedValue(undefined);
let mockUid: string | null = null;
const mockVerifyCode = jest.fn();
jest.mock('../lib/auth', () => ({ useSession: () => ({ session: mockUid ? { user: { id: mockUid } } : null, sendCode: mockSendCode, verifyCode: mockVerifyCode }) }));

const mockFetchMyHandle = jest.fn();
const mockClaimHandle = jest.fn();
// Keep the real pure validators / error class; only stub the two network calls.
jest.mock('../lib/profile', () => ({
  ...jest.requireActual('../lib/profile'),
  fetchMyHandle: (...a: unknown[]) => mockFetchMyHandle(...a),
  claimHandle: (...a: unknown[]) => mockClaimHandle(...a),
}));

import { AuthSheet } from '../components/auth/AuthSheet';
import { HandleTakenError } from '../lib/profile';

beforeEach(() => {
  mockUid = null;
  mockSendCode.mockReset().mockResolvedValue(undefined);
  mockVerifyCode.mockReset().mockImplementation(async () => { mockUid = 'u1'; return 'u1'; });
  mockFetchMyHandle.mockReset().mockResolvedValue('mara'); // default: returning user, has a handle
  mockClaimHandle.mockReset().mockResolvedValue('yourname');
});

async function walkToVerified(code = '123456') {
  fireEvent.changeText(screen.getByLabelText('your email'), 'you@email.com');
  fireEvent.press(screen.getByText('send me a code'));
  const codeField = await screen.findByLabelText('6-digit code');
  fireEvent.changeText(codeField, code);
  fireEvent.press(screen.getByText('let me in'));
}

describe('AuthSheet (email → code → handle)', () => {
  it('a returning user (handle already set) goes straight in after the code', async () => {
    const onAuthed = jest.fn();
    render(<AuthSheet onClose={jest.fn()} onAuthed={onAuthed} />);

    await walkToVerified();
    expect(mockVerifyCode).toHaveBeenCalledWith('you@email.com', '123456');
    // no handle step — flush the awaited handler and assert we're through
    await waitFor(() => expect(onAuthed).toHaveBeenCalledTimes(1));
    expect(mockClaimHandle).not.toHaveBeenCalled();
  });

  it('surfaces a bad code inline, not as a toast', async () => {
    mockVerifyCode.mockRejectedValueOnce(new Error('nope'));
    render(<AuthSheet onClose={jest.fn()} onAuthed={jest.fn()} />);

    await walkToVerified('000000');
    expect(await screen.findByText(/that code didn’t match/)).toBeTruthy();
  });

  it('a first-time user is asked for a handle, then claims it and goes in', async () => {
    mockFetchMyHandle.mockResolvedValue(null); // brand-new: no handle yet
    const onAuthed = jest.fn();
    render(<AuthSheet onClose={jest.fn()} onAuthed={onAuthed} />);

    await walkToVerified();
    const handleField = await screen.findByLabelText('your handle');
    expect(onAuthed).not.toHaveBeenCalled(); // held at the handle step

    fireEvent.changeText(handleField, 'scenicroute');
    fireEvent.press(screen.getByText('claim it'));
    expect(mockClaimHandle).toHaveBeenCalledWith('scenicroute', 'u1');
    await screen.findByText('claim it'); // flush
    expect(onAuthed).toHaveBeenCalled();
  });

  it('rejects an invalid handle inline without hitting the server', async () => {
    mockFetchMyHandle.mockResolvedValue(null);
    render(<AuthSheet onClose={jest.fn()} onAuthed={jest.fn()} />);

    await walkToVerified();
    const handleField = await screen.findByLabelText('your handle');
    fireEvent.changeText(handleField, 'ab'); // too short
    fireEvent.press(screen.getByText('claim it'));

    expect(await screen.findByText(/3 characters or more/)).toBeTruthy();
    expect(mockClaimHandle).not.toHaveBeenCalled();
  });

  it('says a taken handle is taken', async () => {
    mockFetchMyHandle.mockResolvedValue(null);
    mockClaimHandle.mockRejectedValueOnce(new HandleTakenError());
    render(<AuthSheet onClose={jest.fn()} onAuthed={jest.fn()} />);

    await walkToVerified();
    const handleField = await screen.findByLabelText('your handle');
    fireEvent.changeText(handleField, 'mara');
    fireEvent.press(screen.getByText('claim it'));

    expect(await screen.findByText(/that one’s taken/)).toBeTruthy();
  });

  it.each(['mara', null])('retries only the profile after a verified code (%s)', async (handle) => {
    mockFetchMyHandle.mockRejectedValueOnce(new Error('profile unavailable')).mockResolvedValue(handle);
    const onAuthed = jest.fn();
    render(<AuthSheet onClose={jest.fn()} onAuthed={onAuthed} />);
    await walkToVerified();
    expect(await screen.findByText('your code worked, but we couldn’t load your profile. try again.')).toBeTruthy();
    expect(screen.queryByText(/that code didn’t match/)).toBeNull();
    expect(screen.queryByLabelText('6-digit code')).toBeNull();
    expect(screen.queryByLabelText('your handle')).toBeNull();
    expect(onAuthed).not.toHaveBeenCalled();
    fireEvent.press(screen.getByRole('button', { name: 'retry profile' }));
    if (handle) await waitFor(() => expect(onAuthed).toHaveBeenCalledTimes(1));
    else expect(await screen.findByLabelText('your handle')).toBeTruthy();
    expect(mockVerifyCode).toHaveBeenCalledTimes(1);
    expect(mockSendCode).toHaveBeenCalledTimes(1);
    expect(mockFetchMyHandle).toHaveBeenLastCalledWith('u1');
  });

  it('coalesces profile retry taps and ignores its reply after account change', async () => {
    let finish!: (handle: string) => void;
    mockFetchMyHandle.mockRejectedValueOnce(new Error('offline'))
      .mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const onAuthed = jest.fn();
    const view = render(<AuthSheet onClose={jest.fn()} onAuthed={onAuthed} />);
    await walkToVerified();
    await screen.findByText('your code worked, but we couldn’t load your profile. try again.');
    const retry = await screen.findByRole('button', { name: 'retry profile' });
    act(() => { fireEvent.press(retry); fireEvent.press(retry); });
    expect(mockFetchMyHandle).toHaveBeenCalledTimes(2);
    mockUid = 'other'; view.rerender(<AuthSheet onClose={jest.fn()} onAuthed={onAuthed} />);
    expect(screen.queryByLabelText('your handle')).toBeNull();
    expect(screen.queryByRole('button', { name: 'retry profile' })).toBeNull();
    await act(async () => { finish('old_handle'); });
    expect(onAuthed).not.toHaveBeenCalled();
    expect(screen.getByText('your sign-in changed — close this and try again.')).toBeTruthy();
  });

  it('does not complete an abandoned profile lookup after closing/unmounting', async () => {
    let finish!: (handle: string) => void;
    mockFetchMyHandle.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const onAuthed = jest.fn();
    const view = render(<AuthSheet onClose={jest.fn()} onAuthed={onAuthed} />);
    await walkToVerified();
    await waitFor(() => expect(mockFetchMyHandle).toHaveBeenCalled());
    view.unmount();
    await act(async () => { finish('mara'); });
    expect(onAuthed).not.toHaveBeenCalled();
  });

  it('waits for the matching provider event before fetching a profile', async () => {
    mockVerifyCode.mockResolvedValue('u1');
    const onAuthed = jest.fn();
    const view = render(<AuthSheet onClose={jest.fn()} onAuthed={onAuthed} />);
    await walkToVerified();
    await screen.findByText('finish signing in');
    expect(mockFetchMyHandle).not.toHaveBeenCalled();
    mockUid = 'u1'; view.rerender(<AuthSheet onClose={jest.fn()} onAuthed={onAuthed} />);
    await waitFor(() => expect(onAuthed).toHaveBeenCalledTimes(1));
  });

  it('hides a pending handle and ignores a late claim after signing out', async () => {
    mockFetchMyHandle.mockResolvedValue(null);
    let finish!: (handle: string) => void;
    mockClaimHandle.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const onAuthed = jest.fn();
    const view = render(<AuthSheet onClose={jest.fn()} onAuthed={onAuthed} />);
    await walkToVerified();
    fireEvent.changeText(await screen.findByLabelText('your handle'), 'mara');
    fireEvent.press(screen.getByText('claim it'));
    mockUid = null; view.rerender(<AuthSheet onClose={jest.fn()} onAuthed={onAuthed} />);
    expect(screen.queryByLabelText('your handle')).toBeNull();
    await act(async () => { finish('mara'); });
    expect(onAuthed).not.toHaveBeenCalled();
    expect(screen.getByText('your sign-in changed — close this and try again.')).toBeTruthy();
  });
});

describe('AuthSheet resume (restored session, unfinished onboarding)', () => {
  it('starts at a fresh profile read for the session, never asking for email or a code', async () => {
    mockUid = 'restored';
    mockFetchMyHandle.mockResolvedValue(null);
    const onAuthed = jest.fn();
    render(<AuthSheet resumeUid="restored" onClose={jest.fn()} onAuthed={onAuthed} />);
    const field = await screen.findByLabelText('your handle');
    expect(screen.queryByLabelText('your email')).toBeNull();
    expect(mockFetchMyHandle).toHaveBeenCalledWith('restored');
    fireEvent.changeText(field, 'latebloomer');
    fireEvent.press(screen.getByText('claim it'));
    await waitFor(() => expect(onAuthed).toHaveBeenCalledTimes(1));
    expect(mockClaimHandle).toHaveBeenCalledWith('latebloomer', 'restored');
    expect(mockSendCode).not.toHaveBeenCalled();
    expect(mockVerifyCode).not.toHaveBeenCalled();
  });

  it('completes without a claim if the handle was set elsewhere meanwhile', async () => {
    mockUid = 'restored';
    const onAuthed = jest.fn();
    render(<AuthSheet resumeUid="restored" onClose={jest.fn()} onAuthed={onAuthed} />);
    await waitFor(() => expect(onAuthed).toHaveBeenCalledTimes(1));
    expect(mockClaimHandle).not.toHaveBeenCalled();
  });

  it('retries only the profile read after a failure', async () => {
    mockUid = 'restored';
    mockFetchMyHandle.mockRejectedValueOnce(new Error('503')).mockResolvedValue(null);
    render(<AuthSheet resumeUid="restored" onClose={jest.fn()} onAuthed={jest.fn()} />);
    expect(await screen.findByText('we couldn’t load your profile. try again.')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('retry profile'));
    expect(await screen.findByLabelText('your handle')).toBeTruthy();
    expect(mockFetchMyHandle).toHaveBeenCalledTimes(2);
    expect(mockVerifyCode).not.toHaveBeenCalled();
  });

  it('ignores a resume for an account that is not the current session', async () => {
    mockUid = 'someone-else';
    render(<AuthSheet resumeUid="restored" onClose={jest.fn()} onAuthed={jest.fn()} />);
    expect(screen.getByLabelText('your email')).toBeTruthy();
    expect(mockFetchMyHandle).not.toHaveBeenCalled();
  });

  it('invalidates a pending resumed claim when the account changes', async () => {
    mockUid = 'restored';
    mockFetchMyHandle.mockResolvedValue(null);
    let finish!: () => void;
    mockClaimHandle.mockImplementation(() => new Promise<void>((r) => { finish = r; }));
    const onAuthed = jest.fn();
    const view = render(<AuthSheet resumeUid="restored" onClose={jest.fn()} onAuthed={onAuthed} />);
    fireEvent.changeText(await screen.findByLabelText('your handle'), 'latebloomer');
    fireEvent.press(screen.getByText('claim it'));
    mockUid = 'other';
    view.rerender(<AuthSheet resumeUid="restored" onClose={jest.fn()} onAuthed={onAuthed} />);
    await act(async () => { finish(); });
    expect(onAuthed).not.toHaveBeenCalled();
    expect(screen.getByText(/your sign-in changed/)).toBeTruthy();
  });
});
