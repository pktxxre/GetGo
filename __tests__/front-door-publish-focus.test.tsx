import { act, render, screen, fireEvent } from '@testing-library/react-native';
import type { FeedItem } from '../lib/feed';

// Two front-door behaviours the render suite stubs out: which list it publishes for the quest
// sheet to swipe through (the ACTIVE tab's), and the focus refresh that skips the first focus.
jest.mock('expo-router', () => ({
  useRouter: () => ({ replace: jest.fn(), back: jest.fn(), canGoBack: () => false }),
  router: { push: jest.fn(), replace: jest.fn() },
  // Capture the focus callback so the test can play focus events by hand.
  useFocusEffect: (cb: () => void) => {
    mockFocusCb = cb;
  },
}));
let mockFocusCb: (() => void) | null = null;

jest.mock('../lib/auth', () => ({ useSession: () => ({ session: { user: { id: 'u1' } } }) }));
jest.mock('../components/auth/AuthSheet', () => ({ AuthSheet: () => null }));

const mockPublish = jest.fn();
jest.mock('../lib/feedList', () => ({ useFeedList: () => ({ items: [], publish: mockPublish }) }));

let mockFeedState: { items: FeedItem[]; status: string; reload: jest.Mock; refresh: jest.Mock };
jest.mock('../hooks/useFeed', () => ({ useFeed: () => mockFeedState }));

let mockNearbyState: { items: FeedItem[]; status: string; reload: jest.Mock };
jest.mock('../hooks/useNearby', () => ({ useNearby: () => mockNearbyState }));

jest.mock('../hooks/useDelayedLoading', () => ({ useDelayedLoading: (v: boolean) => v }));

import QuestList from '../app/index';

const item = (id: string, neighbourhood: string): FeedItem => ({
  id,
  caption: `caption ${id}`,
  ordinal: 4,
  neighbourhood,
  handle: 'priya',
  photo: { uri: `https://x/${id}.jpg`, aspectRatio: 0.8 },
});

const feedItems = [item('f1', 'Walthamstow'), item('f2', 'Hackney')];
const nearbyItems = [item('n1', 'Deptford')];
const refresh = jest.fn();

beforeEach(() => {
  mockPublish.mockClear();
  refresh.mockClear();
  mockFocusCb = null;
  mockFeedState = { items: feedItems, status: 'ready', reload: jest.fn(), refresh };
  mockNearbyState = { items: nearbyItems, status: 'ready', reload: jest.fn() };
});

const lastPublished = () => mockPublish.mock.calls[mockPublish.mock.calls.length - 1][0];

describe('front door publishes the active tab', () => {
  it('publishes the time feed on open, not the nearby list mounted beside it', () => {
    render(<QuestList />);
    expect(mockPublish).toHaveBeenCalled();
    expect(lastPublished()).toBe(feedItems);
    expect(mockPublish).not.toHaveBeenCalledWith(nearbyItems);
  });

  it('switching to nearby publishes the nearby items; switching back republishes the feed', () => {
    render(<QuestList />);
    fireEvent.press(screen.getByText('nearby'));
    expect(lastPublished()).toBe(nearbyItems);

    fireEvent.press(screen.getByText('what’s new'));
    expect(lastPublished()).toBe(feedItems);
  });
});

describe('front door focus refresh', () => {
  it('skips the first focus, then refreshes on every later focus', () => {
    render(<QuestList />);
    expect(mockFocusCb).not.toBeNull();

    act(() => mockFocusCb!()); // initial focus — the first load already ran
    expect(refresh).not.toHaveBeenCalled();

    act(() => mockFocusCb!()); // back from compose
    expect(refresh).toHaveBeenCalledTimes(1);

    act(() => mockFocusCb!());
    expect(refresh).toHaveBeenCalledTimes(2);
  });
});
