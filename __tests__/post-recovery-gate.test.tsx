import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Text } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { PostRecoveryGate } from '../components/compose/PostRecoveryGate';
import { keepPendingPost, loadPendingPosts, type PendingPost } from '../lib/postRecovery';

let mockUid: string | null = 'u1';
let mockInitializing = false;
const mockReplace = jest.fn();
const mockRecover = jest.fn();
jest.mock('../lib/auth', () => ({ useSession: () => ({
  session: mockUid ? { user: { id: mockUid } } : null, initializing: mockInitializing,
}) }));
jest.mock('../lib/posts', () => ({ recoverPost: (...args: any[]) => mockRecover(...args) }));
jest.mock('expo-router', () => ({
  router: { replace: (...args: any[]) => mockReplace(...args) },
  useRouter: () => ({ canGoBack: () => false, replace: mockReplace }),
}));
const id = '61616161-6161-4161-8161-616161616161';
const record = (): PendingPost => ({ version: 1, owner: 'u1', savedAt: 1, request: {
  p_post_id: id, p_photo_paths: [`u1/${id}/0.jpg`], p_photo_widths: [800], p_photo_heights: [1000],
  p_title: 'quiet corner', p_caption: 'private caption', p_visibility: 'private',
  p_template_id: null, p_effort: null, p_nerve: null, p_cost_pence: null,
  p_lon: null, p_lat: null, p_neighbourhood: null,
} });
const gate = () => <PostRecoveryGate><Text>new composer</Text></PostRecoveryGate>;

beforeEach(async () => {
  jest.clearAllMocks();
  await AsyncStorage.clear();
  mockUid = 'u1'; mockInitializing = false;
  mockRecover.mockReset().mockResolvedValue({ post: { id } });
});

it('waits for session restoration before checking the restored account', async () => {
  await keepPendingPost(record());
  mockInitializing = true; mockUid = null;
  const view = render(gate());
  expect(screen.queryByText('new composer')).toBeNull();
  mockInitializing = false; mockUid = 'u1';
  view.rerender(gate());
  expect(await screen.findByText('quiet corner')).toBeTruthy();
  expect(screen.queryByText('new composer')).toBeNull();
});

it('shows the original frozen text, checks once on double tap and opens the original post', async () => {
  await keepPendingPost(record());
  let finish!: (result: any) => void;
  mockRecover.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
  render(gate());
  expect(await screen.findByText('private caption')).toBeTruthy();
  const button = screen.getByRole('button', { name: 'check post' });
  fireEvent.press(button); fireEvent.press(button);
  expect(mockRecover).toHaveBeenCalledTimes(1);
  expect(mockRecover).toHaveBeenCalledWith(record());
  finish({ post: { id } });
  await waitFor(() => expect(mockReplace).toHaveBeenCalledWith(`/quest/${id}`));
});

it('keeps a failed attempt visible with an inline retry, rather than exposing a fresh composer', async () => {
  await keepPendingPost(record());
  mockRecover.mockRejectedValueOnce(new Error('offline'));
  render(gate());
  fireEvent.press(await screen.findByRole('button', { name: 'check post' }));
  expect(await screen.findByText('couldn’t check that — your attempt is still kept. try again.')).toBeTruthy();
  expect(await loadPendingPosts('u1')).toHaveLength(1);
  expect(screen.queryByText('new composer')).toBeNull();
  fireEvent.press(screen.getByRole('button', { name: 'check post' }));
  await waitFor(() => expect(mockReplace).toHaveBeenCalledWith(`/quest/${id}`));
});

it('requires an explicit second action to forget, without sending a post request', async () => {
  await keepPendingPost(record());
  render(gate());
  fireEvent.press(await screen.findByText('forget this attempt'));
  expect(await loadPendingPosts('u1')).toHaveLength(1);
  fireEvent.press(screen.getByText('keep it'));
  expect(await loadPendingPosts('u1')).toHaveLength(1);
  fireEvent.press(screen.getByText('forget this attempt'));
  fireEvent.press(screen.getByText('forget the reminder'));
  expect(await screen.findByText('new composer')).toBeTruthy();
  expect(await loadPendingPosts('u1')).toEqual([]);
  expect(mockRecover).not.toHaveBeenCalled();
});

it('hides private text on account change and never navigates for an old account response', async () => {
  await keepPendingPost(record());
  let finish!: (result: any) => void;
  mockRecover.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
  const view = render(gate());
  fireEvent.press(await screen.findByRole('button', { name: 'check post' }));
  mockUid = 'u2'; view.rerender(gate());
  expect(screen.queryByText('private caption')).toBeNull();
  finish({ post: { id } });
  await waitFor(() => expect(screen.getByText('new composer')).toBeTruthy());
  expect(mockReplace).not.toHaveBeenCalled();
});

it('does not unmount a stranger’s composed form when OTP establishes a session', async () => {
  mockUid = null;
  const unmount = jest.fn();
  function Form() {
    require('react').useEffect(() => unmount, []);
    return <Text>in-progress form</Text>;
  }
  const view = render(<PostRecoveryGate><Form /></PostRecoveryGate>);
  await screen.findByText('in-progress form');
  mockUid = 'u1'; view.rerender(<PostRecoveryGate><Form /></PostRecoveryGate>);
  expect(screen.getByText('in-progress form')).toBeTruthy();
  expect(unmount).not.toHaveBeenCalled();
});

it('fails closed on corrupt local records and provides an explicit scoped reset', async () => {
  await keepPendingPost(record());
  const [key] = await AsyncStorage.getAllKeys();
  await AsyncStorage.setItem(key, 'broken');
  render(gate());
  expect(await screen.findByText('couldn’t read your kept post attempts. try again, or clear their local reminders below.')).toBeTruthy();
  expect(screen.queryByText('new composer')).toBeNull();
  fireEvent.press(screen.getByText('clear local reminders'));
  fireEvent.press(screen.getByText('forget the reminder'));
  expect(await screen.findByText('new composer')).toBeTruthy();
});

describe('kept attempt refused for a missing handle (034)', () => {
  const refusal = { code: 'GG001', message: 'pick a handle before posting' };
  function MockSheet({ onAuthed, onClose, resumeUid }: any) {
    return <><Text>resume for {resumeUid}</Text><Text onPress={onAuthed}>handle claimed</Text><Text onPress={onClose}>close sheet</Text></>;
  }
  beforeAll(() => {
    jest.spyOn(require('../components/auth/AuthSheet'), 'AuthSheet').mockImplementation(MockSheet as any);
  });

  it('resumes onboarding, then re-checks the same frozen request', async () => {
    await keepPendingPost(record());
    mockRecover.mockRejectedValueOnce(refusal);
    render(gate());
    fireEvent.press(await screen.findByLabelText('check post'));
    expect(await screen.findByText('resume for u1')).toBeTruthy();
    fireEvent.press(screen.getByText('handle claimed'));
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith(`/quest/${id}`));
    expect(mockRecover).toHaveBeenCalledTimes(2);
    expect(mockRecover.mock.calls[1][0]).toEqual(mockRecover.mock.calls[0][0]);
  });

  it('a second refusal after resuming is an error, not another sheet', async () => {
    await keepPendingPost(record());
    mockRecover.mockRejectedValue(refusal);
    render(gate());
    fireEvent.press(await screen.findByLabelText('check post'));
    fireEvent.press(await screen.findByText('handle claimed'));
    expect(await screen.findByText(/couldn’t check that/)).toBeTruthy();
    expect(screen.queryByText('resume for u1')).toBeNull();
    expect(mockRecover).toHaveBeenCalledTimes(2);
    expect(await loadPendingPosts('u1')).toHaveLength(1); // the reminder is still kept
  });

  it('closing the sheet keeps the attempt on the recovery page', async () => {
    await keepPendingPost(record());
    mockRecover.mockRejectedValueOnce(refusal);
    render(gate());
    fireEvent.press(await screen.findByLabelText('check post'));
    fireEvent.press(await screen.findByText('close sheet'));
    expect(screen.getByText('quiet corner')).toBeTruthy();
    expect(await loadPendingPosts('u1')).toHaveLength(1);
  });
});
