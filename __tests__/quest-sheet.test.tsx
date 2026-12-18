import { render, screen, fireEvent } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import type { FeedItem } from '../lib/feed';

// The quest sheet host (app/quest/[id].tsx) — a carousel over whatever ordering the tapped grid
// published. The page itself is QuestPage (covered by quest-detail.test); here it is stood in so
// the suite can see exactly which pages the host chose to mount and in what order.
const mockBack = jest.fn();
const mockReplace = jest.fn();
let mockCanGoBack = false;
let mockParams: Record<string, string> = { id: 'p1' };
let mockTopInset = 0;
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: mockTopInset, right: 0, bottom: 0, left: 0 }),
}));
jest.mock('expo-router', () => ({
  router: {
    back: (...a: any[]) => mockBack(...a),
    replace: (...a: any[]) => mockReplace(...a),
    canGoBack: () => mockCanGoBack,
  },
  useLocalSearchParams: () => mockParams,
}));

let mockFeedItems: FeedItem[] = [];
let mockViewerKey = 'owner-a';
const mockUnmount = jest.fn();
jest.mock('../lib/feedList', () => ({ useFeedList: () => ({ items: mockFeedItems, viewerKey: mockViewerKey, publish: () => {} }) }));

jest.mock('../components/quest/QuestPage', () => ({
  QuestPage: ({ postId, previewUri, topLeft }: any) => {
    require('react').useEffect(() => () => mockUnmount(postId), []);
    const { View, Text: T } = require('react-native');
    return (
      <View>
        <T>{`PAGE ${postId} ${previewUri ?? 'no-preview'}`}</T>
        {topLeft}
      </View>
    );
  },
}));

import QuestSheet from '../app/quest/[id]';

const item = (id: string): FeedItem => ({
  id,
  caption: null,
  ordinal: null,
  neighbourhood: null,
  handle: null,
  photo: { uri: `https://x/${id}.jpg`, aspectRatio: 0.8 },
});

const mountedPages = () =>
  screen.queryAllByText(/^PAGE /).map((n) => String(n.props.children).split(' ')[1]);

beforeEach(() => {
  mockTopInset = 0;
  mockViewerKey = 'owner-a'; mockUnmount.mockClear();
  mockBack.mockClear();
  mockReplace.mockClear();
  mockCanGoBack = false;
  mockParams = { id: 'p1' };
  mockFeedItems = [];
});

describe('QuestSheet carousel', () => {
  it('drops frozen neighbouring previews after viewer change without remounting the active page', () => {
    mockFeedItems = ['a', 'b', 'c', 'd'].map(item); mockParams = { id: 'c' };
    const view = render(<QuestSheet />);
    expect(mountedPages()).toEqual(['b', 'c', 'd']);
    mockViewerKey = 'anonymous'; mockFeedItems = [item('public-new')];
    view.rerender(<QuestSheet />);
    expect(mountedPages()).toEqual(['c']);
    expect(screen.getByText('PAGE c no-preview')).toBeTruthy();
    expect(mockUnmount.mock.calls).not.toContainEqual(['c']);
    mockViewerKey = 'owner-a'; mockFeedItems = ['a', 'b', 'c', 'd'].map(item);
    view.rerender(<QuestSheet />);
    expect(mountedPages()).toEqual(['c']);
    expect(screen.getByText('PAGE c no-preview')).toBeTruthy();
  });
  it('a cold deep link (no published list) is a carousel of one, with no preview photo', () => {
    render(<QuestSheet />);
    expect(mountedPages()).toEqual(['p1']);
    expect(screen.getByText('PAGE p1 no-preview')).toBeTruthy();
  });

  it('falls back to a single page when the tapped id is not in the published list', () => {
    mockFeedItems = [item('a'), item('b')];
    mockParams = { id: 'zzz' };
    render(<QuestSheet />);
    expect(mountedPages()).toEqual(['zzz']);
  });

  it('opens on the tapped quest and mounts only its neighbours, not the whole feed', () => {
    mockFeedItems = ['a', 'b', 'c', 'd', 'e'].map(item);
    mockParams = { id: 'c' };
    render(<QuestSheet />);
    expect(mountedPages()).toEqual(['b', 'c', 'd']);
  });

  it('passes the grid photo down so the page can paint its hero before the fetch lands', () => {
    mockFeedItems = [item('a')];
    mockParams = { id: 'a' };
    render(<QuestSheet />);
    expect(screen.getByText('PAGE a https://x/a.jpg')).toBeTruthy();
  });

  it('tolerates a partial/garbage origin rect (no zoom, page still shows)', () => {
    mockFeedItems = [item('a')];
    mockParams = { id: 'a', ox: '10', oy: '20' }; // ow/oh missing
    render(<QuestSheet />);
    expect(mountedPages()).toEqual(['a']);
  });
});

describe('QuestSheet back chip', () => {
  it('keeps the entire back target below the status bar and preserves the zero-inset layout', () => {
    mockTopInset = 62;
    const view = render(<QuestSheet />);
    const chip = () => screen.getByLabelText('go back');
    expect(StyleSheet.flatten(chip().props.style).top - chip().props.hitSlop.top).toBeGreaterThanOrEqual(62);
    mockTopInset = 0; view.rerender(<QuestSheet />);
    expect(StyleSheet.flatten(chip().props.style).top).toBe(32);
  });
  it('goes back when there is somewhere to go back to', () => {
    mockCanGoBack = true;
    render(<QuestSheet />);
    fireEvent.press(screen.getAllByLabelText('go back')[0]);
    expect(mockBack).toHaveBeenCalled();
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it('a cold deep link with no history lands on the front door instead of dead-ending', () => {
    mockCanGoBack = false;
    render(<QuestSheet />);
    fireEvent.press(screen.getAllByLabelText('go back')[0]);
    expect(mockReplace).toHaveBeenCalledWith('/');
    expect(mockBack).not.toHaveBeenCalled();
  });
});
