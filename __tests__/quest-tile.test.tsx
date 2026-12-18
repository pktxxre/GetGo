import { render, screen, fireEvent } from '@testing-library/react-native';
import type { FeedItem } from '../lib/feed';

// The tile is the door into the quest sheet. It used to push a plain `/quest/<id>` string; it now
// measures its photograph and hands the on-screen rect over as route params so the sheet can fly
// the image out of the grid. The invariant that matters: a failed or missing measurement costs
// the zoom, never the navigation — the quest must open either way.
const mockPush = jest.fn();
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush, replace: jest.fn(), back: jest.fn(), canGoBack: () => false }),
  router: { push: (...a: any[]) => mockPush(...a) },
}));

import { QuestTile } from '../components/feed/QuestTile';

const item = (over: Partial<FeedItem> = {}): FeedItem => ({
  id: 'p1',
  caption: 'the herons do not care about you',
  ordinal: 4,
  neighbourhood: 'Holland Park',
  handle: 'theo',
  photo: { uri: 'https://x/a.jpg', aspectRatio: 0.8 },
  ...over,
});

// Host Views under Jest are mocks whose measureInWindow is a bare jest.fn() that never calls back.
// Find the photo wrapper's native instance (the collapsable={false} view the tile measures) and
// replace that one method so each test decides what the "native" measurement reports.
function stubMeasure(rect: [number, number, number, number]) {
  const nodes = (screen as any).UNSAFE_getAllByProps({ collapsable: false });
  let patched = 0;
  for (const node of nodes) {
    let n: any = node;
    while (n) {
      if (n.instance && typeof n.instance.measureInWindow === 'function') {
        n.instance.measureInWindow = (cb: (...r: number[]) => void) => cb(...rect);
        patched++;
        break;
      }
      n = n.children?.find((c: any) => typeof c === 'object');
    }
  }
  if (!patched) throw new Error('no measurable host view found');
}

beforeEach(() => {
  mockPush.mockClear();
});

function pressTile(rect: [number, number, number, number], over: Partial<FeedItem> = {}) {
  render(<QuestTile item={item(over)} />);
  stubMeasure(rect);
  fireEvent.press(screen.getByRole('button'));
}

describe('QuestTile → quest sheet', () => {
  it('hands the measured photo rect to the sheet so it can zoom from the tile', () => {
    pressTile([12, 340, 180, 225]);
    expect(mockPush).toHaveBeenCalledWith({
      pathname: '/quest/[id]',
      params: { id: 'p1', ox: 12, oy: 340, ow: 180, oh: 225 },
    });
  });

  // Regression guard for the old `/quest/<id>` push: a zero-size measurement (view not laid out
  // yet, or off-screen on web) must still open the quest — just without origin params.
  it('still opens the quest when the measurement is zero-sized (no rect = no zoom, never no quest)', () => {
    pressTile([0, 0, 0, 0]);
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/quest/[id]', params: { id: 'p1' } });
  });

  it('opens a photo-less tile too (placeholder rectangle instead of an image)', () => {
    pressTile([8, 100, 180, 180], { photo: null });
    expect(mockPush).toHaveBeenCalledTimes(1);
    expect(mockPush.mock.calls[0][0].params.id).toBe('p1');
  });

  it('clamps the caption to two lines so one long caption cannot stretch the grid', () => {
    render(<QuestTile item={item()} />);
    expect(screen.getByText('the herons do not care about you').props.numberOfLines).toBe(2);
  });
});
