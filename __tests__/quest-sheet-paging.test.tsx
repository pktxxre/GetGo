import { Dimensions, PanResponder } from 'react-native';
import { render, screen, fireEvent } from '@testing-library/react-native';
import type { FeedItem } from '../lib/feed';

// The quest sheet only mounts the active page and its neighbours. When the pager settles on a
// new offset, `active` must move and the mount window must follow it — otherwise the next page
// over stays blank. QuestPage is stood in so the mounted set is visible.
jest.mock('expo-router', () => ({
  router: { back: jest.fn(), replace: jest.fn(), canGoBack: () => false },
  useLocalSearchParams: () => ({ id: 'a' }),
}));

const item = (id: string): FeedItem => ({
  id,
  caption: null,
  ordinal: null,
  neighbourhood: null,
  handle: null,
  photo: { uri: `https://x/${id}.jpg`, aspectRatio: 0.8 },
});
jest.mock('../lib/feedList', () => ({
  useFeedList: () => ({ items: ['a', 'b', 'c', 'd', 'e', 'f'].map(mockItem), publish: () => {} }),
}));
const mockItem = item;

jest.mock('../components/quest/QuestPage', () => ({
  QuestPage: ({ postId, onScrollY }: any) => {
    const { Text: T } = require('react-native');
    return <T onPress={() => onScrollY(100)}>{`PAGE ${postId}`}</T>;
  },
}));

import QuestSheet from '../app/quest/[id]';

const mountedPages = () =>
  screen.queryAllByText(/^PAGE /).map((n) => String(n.props.children).split(' ')[1]);

const settleAt = (x: number) => {
  const pager = screen.UNSAFE_getAllByProps({ pagingEnabled: true })[0];
  fireEvent(pager, 'momentumScrollEnd', { nativeEvent: { contentOffset: { x, y: 0 } } });
};

describe('QuestSheet paging', () => {
  it('settling on a new page moves the mount window to it', () => {
    const width = Dimensions.get('window').width;
    render(<QuestSheet />);
    expect(mountedPages()).toEqual(['a', 'b']);

    settleAt(3 * width); // swiped to "d"
    expect(mountedPages()).toEqual(['c', 'd', 'e']);

    settleAt(5 * width); // the last page
    expect(mountedPages()).toEqual(['e', 'f']);
  });

  it('settling back on the same page leaves the mounted set alone', () => {
    const width = Dimensions.get('window').width;
    render(<QuestSheet />);
    settleAt(0.2 * width); // rounds to the current page
    expect(mountedPages()).toEqual(['a', 'b']);
  });

  it('re-enables downward dismissal after swiping from a scrolled page', () => {
    const create = jest.spyOn(PanResponder, 'create');
    try {
      render(<QuestSheet />);
      const shouldDismiss = create.mock.calls[0][0].onMoveShouldSetPanResponder!;
      const gesture = { dy: 30, dx: 0 } as Parameters<typeof shouldDismiss>[1];
      const event = {} as Parameters<typeof shouldDismiss>[0];

      expect(shouldDismiss(event, gesture)).toBe(true);
      fireEvent.press(screen.getByText('PAGE a'));
      expect(shouldDismiss(event, gesture)).toBe(false);

      // Settling on the same page must not pretend its vertical scroll has reset.
      settleAt(0);
      expect(shouldDismiss(event, gesture)).toBe(false);

      settleAt(Dimensions.get('window').width);
      expect(shouldDismiss(event, gesture)).toBe(true);

      // A neighbouring page's scroll callback must not disable the active page's drag.
      fireEvent.press(screen.getByText('PAGE a'));
      expect(shouldDismiss(event, gesture)).toBe(true);
      fireEvent.press(screen.getByText('PAGE b'));
      expect(shouldDismiss(event, gesture)).toBe(false);

      // The neighbour was never unmounted: returning to it must preserve its scroll guard.
      settleAt(0);
      expect(shouldDismiss(event, gesture)).toBe(false);

      // Moving two pages away unmounts a. Returning now creates a fresh page at the top.
      settleAt(2 * Dimensions.get('window').width);
      expect(screen.queryByText('PAGE a')).toBeNull();
      settleAt(0);
      expect(shouldDismiss(event, gesture)).toBe(true);
    } finally {
      create.mockRestore();
    }
  });
});
