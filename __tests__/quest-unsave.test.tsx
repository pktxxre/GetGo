import { act, fireEvent, render, screen, userEvent, waitFor } from '@testing-library/react-native';
const mockRead = jest.fn();
const mockSave = jest.fn();
const mockRemove = jest.fn();
let mockUid: string | undefined = 'u1';
jest.mock('../lib/auth', () => ({ useSession: () => ({ session: mockUid ? { user: { id: mockUid } } : null }) }));
jest.mock('expo-router', () => ({ router: { push: jest.fn(), replace: jest.fn() } }));
jest.mock('../lib/saves', () => ({
  getSavedAt: (...args: any[]) => mockRead(...args), saveQuest: (...args: any[]) => mockSave(...args),
  unsaveQuest: (...args: any[]) => mockRemove(...args), mintTemplateFromPost: jest.fn(),
}));
jest.mock('../lib/ratings', () => ({ fetchMyRating: jest.fn().mockResolvedValue(null) }));
jest.mock('../hooks/useQuest', () => ({ useQuest: () => ({ status: 'ready', quest: {
  id: 'p1', templateId: 't1', title: 'quiet corner', caption: 'a quest worth keeping', authorId: 'another-author',
  photos: [], awesome: 0, couldBeCooler: 0, effort: null, nerve: null, costPence: null, ordinal: 4,
} }) }));
jest.mock('../components/auth/AuthSheet', () => ({ AuthSheet: () => null }));
import { QuestPage } from '../components/quest/QuestPage';
import { publishSaveChange } from '../lib/saveChanges';

beforeEach(() => {
  mockUid = 'u1'; mockRead.mockReset().mockResolvedValue('2026-08-12T12:00:00Z');
  mockSave.mockReset().mockResolvedValue('2026-12-12T12:00:00Z'); mockRemove.mockReset().mockResolvedValue(undefined);
});

it('asks explicitly, cancels without changing the saved stamp, then removes and permits resave', async () => {
  const user = userEvent.setup();
  render(<QuestPage postId="p1" />);
  await user.press(await screen.findByText('remove from saved'));
  expect(screen.getByText('remove from saved?')).toBeTruthy();
  expect(mockRemove).not.toHaveBeenCalled();
  await user.press(screen.getByText('keep it'));
  expect(screen.getByText('SAVED · 12 AUG')).toBeTruthy();
  expect(screen.getByLabelText('saved 12 AUG')).toBeTruthy();
  await user.press(screen.getByText('remove from saved'));
  await user.press(screen.getByText('remove from saved'));
  await waitFor(() => expect(screen.queryByText(/^SAVED · /)).toBeNull());
  expect(screen.getByText('quiet corner')).toBeTruthy();
  expect(mockRemove).toHaveBeenCalledWith('u1', 't1');
  // A resave on a neighbouring completion must not reopen an old confirmation here.
  act(() => publishSaveChange({ userId: 'u1', templateId: 't1', saved: true, savedAt: '2026-08-12T12:00:00Z' }));
  expect(screen.queryByText('remove from saved?')).toBeNull();
  act(() => publishSaveChange({ userId: 'u1', templateId: 't1', saved: false }));
  fireEvent.press(screen.getByLabelText('save it'));
  expect(await screen.findByText('saved')).toBeTruthy();
  expect(screen.getByText('SAVED · 12 DEC')).toBeTruthy();
  expect(screen.queryByText('remove from saved?')).toBeNull();
});

it('keeps an uncertain removal aimed at removal and does not offer a misleading cancellation', async () => {
  mockRemove.mockRejectedValueOnce(new Error('lost response'));
  render(<QuestPage postId="p1" />);
  fireEvent.press(await screen.findByText('remove from saved'));
  fireEvent.press(screen.getByText('remove from saved'));
  expect(await screen.findByText('couldn’t confirm removal — try again to check.')).toBeTruthy();
  expect(screen.queryByText('keep it')).toBeNull();
  expect(screen.getByText(/^SAVED · /)).toBeTruthy();
  fireEvent.press(screen.getByText('remove from saved'));
  await waitFor(() => expect(screen.queryByText(/^SAVED · /)).toBeNull());
  expect(mockRemove.mock.calls).toEqual([['u1', 't1'], ['u1', 't1']]);
  expect(mockSave).not.toHaveBeenCalled();
});

it('removes the saved stamp and management controls immediately on sign-out', async () => {
  const view = render(<QuestPage postId="p1" />);
  await screen.findByText('remove from saved');
  mockUid = undefined; view.rerender(<QuestPage postId="p1" />);
  expect(screen.queryByText('remove from saved')).toBeNull();
  expect(screen.queryByText(/^SAVED · /)).toBeNull();
  await act(async () => {});
});
