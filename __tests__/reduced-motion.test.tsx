import { act, render, screen, fireEvent } from '@testing-library/react-native';
import { Animated, Dimensions, PanResponder, ScrollView } from 'react-native';
import type { FeedItem } from '../lib/feed';

// DESIGN.md → Accessibility: "prefers-reduced-motion is honored once, in the shell, for
// everything." The tile → sheet zoom and the tile's press-dip are the two new motions on this
// branch; under reduce motion both must land on their end state without animating.
let mockReduced = false;
jest.mock('../hooks/useReducedMotion', () => ({ useReducedMotion: () => mockReduced }));

const mockPush = jest.fn();
const mockReplace = jest.fn();
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush, replace: jest.fn(), back: jest.fn(), canGoBack: () => false }),
  router: { push: (...a: any[]) => mockPush(...a), back: jest.fn(), replace: (...a: any[]) => mockReplace(...a), canGoBack: () => false },
  useLocalSearchParams: () => ({ id: 'a', ox: '10', oy: '20', ow: '100', oh: '125' }),
  useFocusEffect: () => {},
}));

// The tab-jump checks exercise the screens' real scrollTo calls; fetching/auth are unrelated.
const mockList = { items: [], status: 'ready', reload: jest.fn(), refresh: jest.fn() };
jest.mock('../lib/auth', () => ({ useSession: () => ({ session: { user: { id: 'u1' } } }) }));
jest.mock('../lib/profile', () => ({ fetchMyHandle: jest.fn().mockResolvedValue('theo') }));
jest.mock('../hooks/useFeed', () => ({ useFeed: () => mockList }));
jest.mock('../hooks/useNearby', () => ({ useNearby: () => mockList }));
jest.mock('../hooks/useUserPosts', () => ({ useUserPosts: () => mockList }));
jest.mock('../hooks/useSavedQuests', () => ({ useSavedQuests: () => mockList }));
jest.mock('../components/auth/AuthSheet', () => ({ AuthSheet: () => null }));

const item = (id: string): FeedItem => ({
  id,
  caption: 'cap',
  ordinal: 4,
  neighbourhood: 'Hackney',
  handle: 'theo',
  photo: { uri: `https://x/${id}.jpg`, aspectRatio: 0.8 },
});
jest.mock('../lib/feedList', () => ({ useFeedList: () => ({ items: [item('a')], publish: () => {} }) }));

// The page reports where its hero landed as soon as it mounts, which is what arms the zoom.
jest.mock('../components/quest/QuestPage', () => ({
  QuestPage: ({ onHeroRect }: any) => {
    require('react').useEffect(() => {
      onHeroRect?.({ x: 0, y: 0, width: 390, height: 487 });
    }, []);
    return null;
  },
}));

import QuestSheet from '../app/quest/[id]';
import QuestList from '../app/index';
import YouScreen from '../app/you';
import { QuestTile } from '../components/feed/QuestTile';

beforeEach(() => {
  mockReduced = false;
  mockPush.mockClear();
  mockReplace.mockClear();
});

afterEach(() => jest.restoreAllMocks());

// Jest runs Animated to completion synchronously, so "is the overlay on screen" can't tell the
// two paths apart. Whether the flight was started at all can.
describe('quest sheet zoom', () => {
  it('flies the photograph by default', () => {
    const timing = jest.spyOn(Animated, 'timing');
    render(<QuestSheet />);
    expect(timing).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ toValue: 1 }));
    timing.mockRestore();
  });

  it('under reduce motion, skips the flight and shows the quest at once', () => {
    mockReduced = true;
    const timing = jest.spyOn(Animated, 'timing');
    render(<QuestSheet />);
    expect(timing).not.toHaveBeenCalled();
    timing.mockRestore();
  });
});

describe('tile press', () => {
  it('dips the tile by default', () => {
    const timing = jest.spyOn(Animated, 'timing');
    render(<QuestTile item={item('a')} />);
    fireEvent(screen.getByRole('button'), 'pressIn');
    expect(timing).toHaveBeenCalled();
    timing.mockRestore();
  });

  it('under reduce motion, does not animate the press', () => {
    mockReduced = true;
    const timing = jest.spyOn(Animated, 'timing');
    render(<QuestTile item={item('a')} />);
    fireEvent(screen.getByRole('button'), 'pressIn');
    expect(timing).not.toHaveBeenCalled();
    timing.mockRestore();
  });
});

describe.each([false, true])('quest sheet drag (reduced motion: %s)', (reduced) => {
  const gesture = (dy: number, vy = 0) => ({ dy, dx: 0, vy }) as Parameters<
    NonNullable<Parameters<typeof PanResponder.create>[0]['onPanResponderRelease']>
  >[1];

  it('closes after a long pull, animating only by default', () => {
    mockReduced = reduced;
    const create = jest.spyOn(PanResponder, 'create');
    render(<QuestSheet />);
    const handlers = create.mock.calls[0][0];
    // Install after the opening zoom, so only dismissal can trigger this spy.
    const start = jest.fn();
    const timing = jest.spyOn(Animated, 'timing').mockReturnValue({
      start, stop: jest.fn(), reset: jest.fn(),
    });
    act(() => handlers.onPanResponderRelease!({} as never, gesture(150)));

    if (reduced) {
      expect(timing).not.toHaveBeenCalled();
      expect(mockReplace).toHaveBeenCalledWith('/');
    } else {
      expect(timing).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ toValue: 900 }));
      expect(mockReplace).not.toHaveBeenCalled();
      // Navigation waits for the slide to finish, not merely for the finger to lift.
      act(() => start.mock.calls[0][0]({ finished: true }));
      expect(mockReplace).toHaveBeenCalledWith('/');
    }
  });

  it('returns a cancelled drag to rest without closing, animating only by default', () => {
    mockReduced = reduced;
    const create = jest.spyOn(PanResponder, 'create');
    render(<QuestSheet />);
    const handlers = create.mock.calls[0][0];
    const timing = jest.spyOn(Animated, 'timing');
    const setValue = jest.spyOn(Animated.Value.prototype, 'setValue');

    act(() => handlers.onPanResponderMove!({} as never, gesture(50)));
    expect(setValue).toHaveBeenCalledWith(50); // direct manipulation still follows the finger
    setValue.mockClear();
    act(() => handlers.onPanResponderRelease!({} as never, gesture(50)));

    if (reduced) {
      expect(timing).not.toHaveBeenCalled();
      expect(setValue).toHaveBeenCalledWith(0);
    } else {
      expect(timing).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ toValue: 0 }));
    }
    expect(mockReplace).not.toHaveBeenCalled();
  });
});

describe.each([
  { name: 'front door', Screen: QuestList, tab: 'nearby', index: 3 },
  { name: 'your log', Screen: YouScreen, tab: 'saved', index: 1 },
])('$name tab jump', ({ Screen, tab, index }) => {
  it.each([false, true])('animates only when reduced motion is false (reduced: %s)', async (reduced) => {
    mockReduced = reduced;
    const scrollTo = jest.spyOn(ScrollView.prototype, 'scrollTo');
    render(<Screen />);
    await act(async () => {}); // let the log's handle lookup settle
    scrollTo.mockClear(); // exclude the initial width-alignment effect

    fireEvent.press(screen.getByRole('tab', { name: tab }));
    expect(scrollTo).toHaveBeenCalledWith({
      x: index * Dimensions.get('window').width,
      animated: !reduced,
    });
    expect(screen.getByRole('tab', { name: tab }).props.accessibilityState.selected).toBe(true);
  });
});

// Regression: the tile navigated only from inside measureInWindow's callback. Host views under
// Jest never call it back, standing in for a detached view or a dropped measurement on device:
// the tap used to do nothing at all. It must open the quest anyway, just without the zoom.
describe('tile measurement fallback', () => {
  it('opens the quest without the zoom when the measurement never reports back', () => {
    jest.useFakeTimers();
    try {
      render(<QuestTile item={item('a')} />);
      fireEvent.press(screen.getByRole('button'));
      expect(mockPush).not.toHaveBeenCalled();
      act(() => {
        jest.advanceTimersByTime(200);
      });
      expect(mockPush).toHaveBeenCalledTimes(1);
      expect(mockPush).toHaveBeenCalledWith({ pathname: '/quest/[id]', params: { id: 'a' } });
    } finally {
      jest.useRealTimers();
    }
  });
});
