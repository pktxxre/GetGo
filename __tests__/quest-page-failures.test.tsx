import { act, render, screen, fireEvent, waitFor } from '@testing-library/react-native';
import type { QuestDetail } from '../lib/quest';

// QuestPage's two failure paths: a save that fails must say so inline and leave the button
// usable for another go, and a rating that fails must roll its optimistic count back.
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn() },
  useRouter: () => ({ replace: jest.fn(), back: jest.fn(), canGoBack: () => false }),
}));

let mockQuestState: { quest: QuestDetail | null; status: string; reload: jest.Mock };
jest.mock('../hooks/useQuest', () => ({ useQuest: () => mockQuestState }));

let mockSession: any;
jest.mock('../lib/auth', () => ({ useSession: () => mockSession }));

const mockSaveQuest = jest.fn();
jest.mock('../lib/saves', () => ({
  saveQuest: (...a: any[]) => mockSaveQuest(...a),
  getSavedAt: jest.fn().mockResolvedValue(null),
  mintTemplateFromPost: jest.fn().mockResolvedValue('minted'),
}));

const mockCast = jest.fn();
const mockRetract = jest.fn();
jest.mock('../lib/ratings', () => ({
  castRating: (...a: any[]) => mockCast(...a),
  retractRating: (...a: any[]) => mockRetract(...a),
  fetchMyRating: jest.fn().mockResolvedValue(null),
}));

jest.mock('../components/quest/ReportSheet', () => ({ ReportSheet: () => null }));

import { QuestPage } from '../components/quest/QuestPage';

const quest = (): QuestDetail => ({
  id: 'p1',
  templateId: 't1',
  title: 'find the herons in kyoto garden',
  caption: 'the herons do not care about you',
  ordinal: 212,
  handle: 'theo',
  authorId: 'u-theo',
  neighbourhood: 'Holland Park',
  effort: 1,
  nerve: 2,
  costPence: 0,
  photos: [{ uri: 'https://x/a.jpg', aspectRatio: 0.8 }],
  awesome: 2,
  couldBeCooler: 1,
});

const SAVE_ERROR = 'couldn’t save — give it another go.';
const RATE_ERROR = 'couldn’t save that — give it another go.';

beforeEach(() => {
  mockSaveQuest.mockReset();
  mockCast.mockReset();
  mockRetract.mockReset();
  mockSession = { session: { user: { id: 'u1' } } };
  mockQuestState = { quest: quest(), status: 'ready', reload: jest.fn() };
});

describe('QuestPage save failure', () => {
  it('shows the inline failure copy, re-enables `save it`, and a retry succeeds', async () => {
    mockSaveQuest.mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce('2026-08-12T12:00:00Z');
    render(<QuestPage postId="p1" />);

    fireEvent.press(screen.getByLabelText('save it'));
    expect(await screen.findByText(SAVE_ERROR)).toBeTruthy();
    // Not stuck on "saving…" and not falsely "saved": the verb is back for another go.
    expect(screen.getByText('save it')).toBeTruthy();
    expect(screen.queryByText('saved')).toBeNull();
    expect(screen.getByLabelText('save it').props.accessibilityState?.disabled).toBeFalsy();

    // Retry: the same button, and a success clears the error.
    fireEvent.press(screen.getByLabelText('save it'));
    expect(await screen.findByText('saved')).toBeTruthy();
    expect(screen.queryByText(SAVE_ERROR)).toBeNull();
    expect(mockSaveQuest).toHaveBeenCalledTimes(2);
    expect(mockSaveQuest).toHaveBeenLastCalledWith('u1', 't1');
  });
});

describe('QuestPage rating failure', () => {
  it('never rolls a previous viewer’s failed rating back into the new viewer’s UI', async () => {
    let reject!: (e: Error) => void;
    mockCast.mockImplementationOnce(() => new Promise((_, no) => { reject = no; }));
    const view = render(<QuestPage postId="p1" />);
    await act(async () => {});
    fireEvent.press(screen.getByLabelText('awesome'));
    expect(screen.getByText('3 said awesome. 1 said could be cooler.')).toBeTruthy();
    mockSession = { session: { user: { id: 'u2' } } };
    view.rerender(<QuestPage postId="p1" />);
    await act(async () => reject(new Error('old viewer request failed')));
    expect(screen.getByText('2 said awesome. 1 said could be cooler.')).toBeTruthy();
    expect(screen.queryByText(RATE_ERROR)).toBeNull();
    expect(screen.getByLabelText('awesome').props.accessibilityState.selected).toBe(false);
  });
  it('rolls the optimistic count and selection back, and says so', async () => {
    let rejectCast: (e: Error) => void = () => {};
    mockCast.mockImplementationOnce(() => new Promise((_, reject) => (rejectCast = reject)));
    render(<QuestPage postId="p1" />);
    // Let the on-open fetch of your existing rating (none) land first, so it can't race the tap.
    await act(async () => {});
    expect(screen.getByText('2 said awesome. 1 said could be cooler.')).toBeTruthy();

    fireEvent.press(screen.getByLabelText('awesome'));
    // Optimistic: the sentence and selection move before the server answers.
    expect(await screen.findByText('3 said awesome. 1 said could be cooler.')).toBeTruthy();
    expect(screen.getByLabelText('awesome').props.accessibilityState.selected).toBe(true);
    expect(mockCast).toHaveBeenCalledWith('p1', 'u1', 'awesome');

    rejectCast(new Error('network'));

    expect(await screen.findByText(RATE_ERROR)).toBeTruthy();
    expect(screen.getByText('2 said awesome. 1 said could be cooler.')).toBeTruthy();
    expect(screen.queryByText('3 said awesome. 1 said could be cooler.')).toBeNull();
    await waitFor(() =>
      expect(screen.getByLabelText('awesome').props.accessibilityState.selected).toBe(false),
    );
  });
});
