import { render, screen, fireEvent } from '@testing-library/react-native';
import type { FeedItem } from '../lib/feed';

// A failed *saved* fetch is handled inline on its own page — the quests tab beside it keeps
// working — and its retry reloads the saved list, not your posts.
jest.mock('expo-router', () => ({
  useFocusEffect: () => {},
  router: { push: jest.fn(), replace: jest.fn() },
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => false }),
}));

jest.mock('../lib/auth', () => ({ useSession: () => ({ session: { user: { id: 'u1' } } }) }));
jest.mock('../lib/profile', () => ({ fetchMyHandle: jest.fn().mockResolvedValue('scenic_route') }));
jest.mock('../hooks/useDelayedLoading', () => ({ useDelayedLoading: (v: boolean) => v }));
jest.mock('../components/auth/AuthSheet', () => ({ AuthSheet: () => null }));

let mockState: { items: FeedItem[]; status: string; reload: jest.Mock };
const questsReload = jest.fn();
jest.mock('../hooks/useUserPosts', () => ({ useUserPosts: () => mockState }));

let mockSaved: { items: FeedItem[]; status: string; reload: jest.Mock };
const savedReload = jest.fn();
jest.mock('../hooks/useSavedQuests', () => ({ useSavedQuests: () => mockSaved }));

import YouScreen from '../app/you';

const item = (id: string): FeedItem => ({
  id,
  caption: 'did a thing',
  ordinal: 1,
  neighbourhood: 'Peckham',
  handle: 'scenic_route',
  photo: { uri: 'https://x/a.jpg', aspectRatio: 0.8 },
});

beforeEach(() => {
  questsReload.mockClear();
  savedReload.mockClear();
  mockState = { items: [item('p1')], status: 'ready', reload: questsReload };
  mockSaved = { items: [], status: 'error', reload: savedReload };
});

describe('YouScreen saved tab error', () => {
  it('shows the inline failure on the saved page, and retry reloads saved only', async () => {
    render(<YouScreen />);
    await screen.findByText('@scenic_route');
    fireEvent.press(screen.getByText('saved'));

    expect(screen.getByText('DIDN’T LOAD')).toBeTruthy();
    expect(screen.getByText('something got in the way. give it another go.')).toBeTruthy();
    // Inline, not a full-screen takeover: the header and tabs are still there.
    expect(screen.getByText('@scenic_route')).toBeTruthy();
    expect(screen.queryByText('taking the scenic route')).toBeNull();

    fireEvent.press(screen.getByText('try again'));
    expect(savedReload).toHaveBeenCalledTimes(1);
    expect(questsReload).not.toHaveBeenCalled();
  });

  it('a ready saved list shows no failure copy', async () => {
    mockSaved = { items: [], status: 'ready', reload: savedReload };
    render(<YouScreen />);
    await screen.findByText('@scenic_route');
    fireEvent.press(screen.getByText('saved'));
    expect(screen.queryByText('DIDN’T LOAD')).toBeNull();
    expect(screen.queryByText('try again')).toBeNull();
  });
});
