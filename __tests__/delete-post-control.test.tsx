import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
const mockDelete = jest.fn();
const mockReplace = jest.fn();
let mockUid: string | null = 'u1';
jest.mock('../lib/deletePost', () => ({ deletePost: (...args: any[]) => mockDelete(...args) }));
jest.mock('../lib/auth', () => ({ useSession: () => ({ session: mockUid ? { user: { id: mockUid } } : null }) }));
jest.mock('expo-router', () => ({ router: { replace: (...args: any[]) => mockReplace(...args) } }));
import { DeletePostControl } from '../components/quest/DeletePostControl';
const control = () => <DeletePostControl postId="p1" authorId="u1" />;
beforeEach(() => { mockUid = 'u1'; mockDelete.mockReset().mockResolvedValue(undefined); mockReplace.mockClear(); });

it.each([null, 'u2'])('never exposes removal to viewer %s', (uid) => {
  mockUid = uid;
  render(control());
  expect(screen.queryByRole('button', { name: 'remove this post' })).toBeNull();
});

it('asks in place before sending anything, and keep it cancels', () => {
  render(control());
  fireEvent.press(screen.getByText('remove this post'));
  expect(screen.getByText(/photo links already shared may still work/)).toBeTruthy();
  expect(mockDelete).not.toHaveBeenCalled();
  fireEvent.press(screen.getByText('keep it'));
  expect(screen.queryByText('remove this post?')).toBeNull();
  expect(mockDelete).not.toHaveBeenCalled();
});

it('coalesces double taps and opens the refreshed log only after confirmation', async () => {
  let finish!: () => void;
  mockDelete.mockImplementation(() => new Promise<void>((resolve) => { finish = resolve; }));
  render(control());
  fireEvent.press(screen.getByText('remove this post'));
  const button = screen.getByRole('button', { name: 'remove post for good' });
  fireEvent.press(button); fireEvent.press(button);
  expect(mockDelete).toHaveBeenCalledTimes(1);
  expect(mockReplace).not.toHaveBeenCalled();
  await act(async () => finish());
  expect(mockReplace).toHaveBeenCalledWith('/you');
});

it('keeps a lost outcome inline and retries the original post ID', async () => {
  mockDelete.mockRejectedValueOnce(new Error('lost reply'));
  render(control());
  fireEvent.press(screen.getByText('remove this post'));
  fireEvent.press(screen.getByRole('button', { name: 'remove post for good' }));
  expect(await screen.findByText('couldn’t confirm removal — try again to check.')).toBeTruthy();
  expect(mockReplace).not.toHaveBeenCalled();
  fireEvent.press(screen.getByRole('button', { name: 'remove post for good' }));
  await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/you'));
  expect(mockDelete.mock.calls).toEqual([['p1'], ['p1']]);
});

it('does not offer keep it after a removal may already have committed', async () => {
  let reject!: (reason: Error) => void;
  mockDelete.mockImplementationOnce(() => new Promise<void>((_resolve, fail) => { reject = fail; }));
  render(control());
  fireEvent.press(screen.getByText('remove this post'));
  expect(screen.getByRole('button', { name: 'keep it' })).toBeTruthy();
  fireEvent.press(screen.getByRole('button', { name: 'remove post for good' }));
  await act(async () => reject(new Error('response lost after commit')));
  expect(screen.getByText('couldn’t confirm removal — try again to check.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'keep it' })).toBeNull();
  expect(mockReplace).not.toHaveBeenCalled();
  fireEvent.press(screen.getByRole('button', { name: 'remove post for good' }));
  await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/you'));
  expect(mockDelete.mock.calls).toEqual([['p1'], ['p1']]);
});

it('suppresses a late response after the author signs out', async () => {
  let finish!: () => void;
  mockDelete.mockImplementation(() => new Promise<void>((resolve) => { finish = resolve; }));
  const view = render(control());
  fireEvent.press(screen.getByText('remove this post'));
  fireEvent.press(screen.getByRole('button', { name: 'remove post for good' }));
  mockUid = null; view.rerender(control());
  expect(screen.queryByText('remove this post?')).toBeNull();
  await act(async () => finish());
  expect(mockReplace).not.toHaveBeenCalled();
});

it('does not navigate after leaving the quest during the request', async () => {
  let finish!: () => void;
  mockDelete.mockImplementation(() => new Promise<void>((resolve) => { finish = resolve; }));
  const view = render(control());
  fireEvent.press(screen.getByText('remove this post'));
  fireEvent.press(screen.getByRole('button', { name: 'remove post for good' }));
  view.unmount();
  await act(async () => finish());
  expect(mockReplace).not.toHaveBeenCalled();
});
