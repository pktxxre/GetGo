import { act, render, screen, fireEvent } from '@testing-library/react-native';
import { Animated } from 'react-native';
import type { FeedItem } from '../lib/feed';

// DESIGN.md → Accessibility: "prefers-reduced-motion is honored once, in the shell, for
// everything." The tile → sheet zoom and the tile's press-dip are the two new motions on this
// branch; under reduce motion both must land on their end state without animating.
let mockReduced = false;
jest.mock('../hooks/useReducedMotion', () => ({ useReducedMotion: () => mockReduced }));

const mockPush = jest.fn();
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush, replace: jest.fn(), back: jest.fn(), canGoBack: () => false }),
  router: { push: (...a: any[]) => mockPush(...a), back: jest.fn(), replace: jest.fn(), canGoBack: () => false },
  useLocalSearchParams: () => ({ id: 'a', ox: '10', oy: '20', ow: '100', oh: '125' }),
}));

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
import { QuestTile } from '../components/feed/QuestTile';

beforeEach(() => {
  mockReduced = false;
  mockPush.mockClear();
});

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
