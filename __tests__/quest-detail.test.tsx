import { render, screen, fireEvent, waitFor } from '@testing-library/react-native';
import type { QuestDetail } from '../lib/quest';

const mockReplace = jest.fn();
const mockPush = jest.fn();
jest.mock('expo-router', () => ({
  useRouter: () => ({ replace: mockReplace, back: jest.fn(), canGoBack: () => false }),
  router: { push: (...a: any[]) => mockPush(...a), replace: (...a: any[]) => mockReplace(...a) },
  useLocalSearchParams: () => ({ id: 'p1' }),
}));

let mockQuestState: { quest: QuestDetail | null; status: string; reload: jest.Mock };
const reload = jest.fn();
jest.mock('../hooks/useQuest', () => ({ useQuest: () => mockQuestState }));

// Auth + saves are stubbed: this suite tests the screen's wiring (which surface for which
// state), not the real OTP/RLS round-trip (that's the e2e script + pgTAP).
let mockSession: any;
jest.mock('../lib/auth', () => ({ useSession: () => mockSession }));

const mockSaveQuest = jest.fn().mockResolvedValue('2026-08-12T12:00:00Z');
const mockSavedAt = jest.fn().mockResolvedValue(null);
const mockMint = jest.fn().mockResolvedValue('minted-t9');
jest.mock('../lib/saves', () => ({
  saveQuest: (...a: any[]) => mockSaveQuest(...a),
  getSavedAt: (...a: any[]) => mockSavedAt(...a),
  mintTemplateFromPost: (...a: any[]) => mockMint(...a),
}));

const mockCast = jest.fn().mockResolvedValue(undefined);
const mockRetract = jest.fn().mockResolvedValue(undefined);
const mockMyRating = jest.fn().mockResolvedValue(null);
jest.mock('../lib/ratings', () => ({
  castRating: (...a: any[]) => mockCast(...a),
  retractRating: (...a: any[]) => mockRetract(...a),
  fetchMyRating: (...a: any[]) => mockMyRating(...a),
}));

// Stand in for the report sheet — the quest screen's concern is showing the link + opening it,
// not the sheet's internals (those are report-sheet.test).
jest.mock('../components/quest/ReportSheet', () => ({
  ReportSheet: () => {
    const { Text } = require('react-native');
    return <Text>REPORT SHEET OPEN</Text>;
  },
}));

import QuestDetailScreen from '../app/quest/[id]';

const quest = (over: Partial<QuestDetail> = {}): QuestDetail => ({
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
  ...over,
});

const signedOut = { session: null, initializing: false, sendCode: jest.fn(), verifyCode: jest.fn(), signOut: jest.fn() };
const signedIn = { ...signedOut, session: { user: { id: 'u1' } } };

beforeEach(() => {
  reload.mockClear();
  mockReplace.mockClear();
  mockSaveQuest.mockClear();
  mockSavedAt.mockClear();
  mockMint.mockClear();
  mockPush.mockClear();
  mockCast.mockClear();
  mockRetract.mockClear();
  mockMyRating.mockClear().mockResolvedValue(null);
  mockSession = signedOut;
});

describe('QuestDetail screen', () => {
  it('does not carry an open report sheet into a different signed-in account', async () => {
    mockSession = signedIn;
    mockQuestState = { quest: quest(), status: 'ready', reload };
    const view = render(<QuestDetailScreen />);
    fireEvent.press(screen.getByText('report this quest'));
    expect(screen.getByText('REPORT SHEET OPEN')).toBeTruthy();
    mockSession = { ...signedIn, session: { user: { id: 'u2' } } };
    view.rerender(<QuestDetailScreen />);
    expect(screen.queryByText('REPORT SHEET OPEN')).toBeNull();
  });
  it('renders title, stamp values, byline and reception when ready', () => {
    mockQuestState = { quest: quest(), status: 'ready', reload };
    render(<QuestDetailScreen />);
    expect(screen.getByText('find the herons in kyoto garden')).toBeTruthy();
    expect(screen.getByText('212TH')).toBeTruthy();
    expect(screen.getByText('free')).toBeTruthy();
    expect(screen.getByText('low')).toBeTruthy();
    expect(screen.getByText('@theo')).toBeTruthy();
    expect(screen.getByText('2 said awesome. 1 said could be cooler.')).toBeTruthy();
  });

  it('a signed-out save opens the auth sheet, does not persist yet', () => {
    mockQuestState = { quest: quest(), status: 'ready', reload };
    render(<QuestDetailScreen />);
    fireEvent.press(screen.getByText('save it'));
    expect(screen.getByText('save it to your log')).toBeTruthy(); // AuthSheet
    expect(mockSaveQuest).not.toHaveBeenCalled();
  });

  it('a signed-in save persists and lands the stamp', async () => {
    mockSession = signedIn;
    mockQuestState = { quest: quest(), status: 'ready', reload };
    render(<QuestDetailScreen />);
    fireEvent.press(screen.getByText('save it'));
    expect(await screen.findByText('saved')).toBeTruthy(); // button resting state
    expect(mockSaveQuest).toHaveBeenCalledWith('u1', 't1');
    expect(mockMint).not.toHaveBeenCalled(); // templated post skips the mint
    expect(screen.getByText(/^SAVED · /)).toBeTruthy(); // the stamp landed
  });

  it('saving a first-of-its-kind post mints a template first, then saves with it', async () => {
    mockSession = signedIn;
    // templateId null → the post has no template yet; the button is enabled, not disabled.
    mockQuestState = { quest: quest({ templateId: null }), status: 'ready', reload };
    render(<QuestDetailScreen />);
    fireEvent.press(screen.getByText('save it'));
    expect(await screen.findByText('saved')).toBeTruthy();
    expect(mockMint).toHaveBeenCalledWith('p1'); // minted from the post id
    expect(mockSaveQuest).toHaveBeenCalledWith('u1', 'minted-t9'); // saved against the mint
  });

  it('offers "i did this too" on a real quest (signed in), routing to compose in redo mode', () => {
    mockSession = signedIn;
    mockQuestState = { quest: quest(), status: 'ready', reload };
    render(<QuestDetailScreen />);
    fireEvent.press(screen.getByText('i did this too'));
    expect(mockPush).toHaveBeenCalledWith({
      pathname: '/compose',
      params: { templateId: 't1', questTitle: 'find the herons in kyoto garden' },
    });
  });

  it('hides "i did this too" from a signed-out stranger — a stranger gets exactly one verb (DESIGN)', () => {
    mockSession = signedOut;
    mockQuestState = { quest: quest(), status: 'ready', reload };
    render(<QuestDetailScreen />);
    expect(screen.getByText('save it')).toBeTruthy(); // the one verb a stranger gets
    expect(screen.queryByText('i did this too')).toBeNull();
  });

  it('hides "i did this too" on a first-of-its-kind post (no template to redo yet)', () => {
    mockSession = signedIn;
    mockQuestState = { quest: quest({ templateId: null }), status: 'ready', reload };
    render(<QuestDetailScreen />);
    expect(screen.queryByText('i did this too')).toBeNull();
  });

  it('the byline links to the author’s quests', () => {
    mockQuestState = { quest: quest(), status: 'ready', reload };
    render(<QuestDetailScreen />);
    fireEvent.press(screen.getByLabelText("see @theo's quests"));
    expect(mockPush).toHaveBeenCalledWith({
      pathname: '/user/[id]',
      params: { id: 'u-theo', handle: 'theo' },
    });
  });

  it('a stranger sees no rating buttons — just the one verb (save it)', () => {
    mockQuestState = { quest: quest(), status: 'ready', reload };
    render(<QuestDetailScreen />);
    expect(screen.queryByText('awesome')).toBeNull();
    expect(screen.queryByText('could be cooler')).toBeNull();
  });

  it('the author can’t rate their own quest (no self-rating)', () => {
    mockSession = { ...signedIn, session: { user: { id: 'u-theo' } } }; // author id
    mockQuestState = { quest: quest(), status: 'ready', reload };
    render(<QuestDetailScreen />);
    expect(screen.queryByText('could be cooler')).toBeNull();
  });

  it('a signed-in non-author casts a rating, and the sentence updates live', async () => {
    mockSession = signedIn; // u1, not the author (u-theo)
    mockQuestState = { quest: quest(), status: 'ready', reload };
    render(<QuestDetailScreen />);
    expect(screen.getByText('2 said awesome. 1 said could be cooler.')).toBeTruthy();
    fireEvent.press(screen.getByText('awesome'));
    expect(mockCast).toHaveBeenCalledWith('p1', 'u1', 'awesome');
    expect(await screen.findByText('3 said awesome. 1 said could be cooler.')).toBeTruthy();
  });

  it('re-tapping your rating retracts it and rolls the count back', async () => {
    mockSession = signedIn;
    mockMyRating.mockResolvedValue('awesome'); // already rated on open
    mockQuestState = { quest: quest(), status: 'ready', reload };
    render(<QuestDetailScreen />);
    // Wait for the fetched rating to mark the button active before re-tapping to retract.
    await waitFor(() => expect(screen.getByLabelText('awesome').props.accessibilityState.selected).toBe(true));
    fireEvent.press(screen.getByLabelText('awesome'));
    expect(mockRetract).toHaveBeenCalledWith('p1', 'u1');
    expect(await screen.findByText('1 said awesome. 1 said could be cooler.')).toBeTruthy();
  });

  it('a signed-in non-author can open the report sheet', () => {
    mockSession = signedIn; // u1, not the author (u-theo)
    mockQuestState = { quest: quest(), status: 'ready', reload };
    render(<QuestDetailScreen />);
    fireEvent.press(screen.getByText('report this quest'));
    expect(screen.getByText('REPORT SHEET OPEN')).toBeTruthy();
  });

  it('a stranger and the author see no report link', () => {
    mockQuestState = { quest: quest(), status: 'ready', reload };
    render(<QuestDetailScreen />); // signedOut
    expect(screen.queryByText('report this quest')).toBeNull();
  });

  it('a missing/invisible post is notFound, not an error', () => {
    mockQuestState = { quest: null, status: 'notFound', reload };
    render(<QuestDetailScreen />);
    expect(screen.getByText('this one isn’t in the archive')).toBeTruthy();
  });

  it('a network failure offers retry wired to reload', () => {
    mockQuestState = { quest: null, status: 'error', reload };
    render(<QuestDetailScreen />);
    fireEvent.press(screen.getByText('try again'));
    expect(reload).toHaveBeenCalled();
  });
});
