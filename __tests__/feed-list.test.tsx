let mockUid: string | null = null;
jest.mock('../lib/auth', () => ({ useSession: () => ({ session: mockUid ? { user: { id: mockUid } } : null, initializing: false }) }));
import { useEffect } from 'react';
import { Text } from 'react-native';
import { render, screen, act } from '@testing-library/react-native';
import { FeedListProvider, useFeedList } from '../lib/feedList';
import type { FeedItem } from '../lib/feed';

// The ambient ordering the quest sheet swipes through. Two properties carry the weight: a cold
// deep link (no provider data) must read as an empty list — the sheet becomes a carousel of
// one — and an unchanged republish must not re-render every consumer, because several grids are
// mounted at once and each publishes from an effect on every items change.
const item = (id: string): FeedItem => ({
  id,
  caption: null,
  ordinal: null,
  neighbourhood: null,
  handle: null,
  photo: null,
});

let renders = 0;
function Reader() {
  const { items } = useFeedList();
  renders++;
  return <Text testID="ids">{items.map((i) => i.id).join(',') || 'empty'}</Text>;
}

let publishRef: ((items: FeedItem[]) => void) | null = null;
function Publisher() {
  const { publish } = useFeedList();
  useEffect(() => {
    publishRef = publish;
  }, [publish]);
  return null;
}

beforeEach(() => {
  mockUid = null;
  renders = 0;
  publishRef = null;
});

describe('useFeedList', () => {
  it('clears previews on viewer change and rejects the previous viewer’s captured publisher', () => {
    mockUid = 'owner-a';
    const tree = () => <FeedListProvider><Publisher /><Reader /></FeedListProvider>;
    const view = render(tree());
    act(() => publishRef!([item('private-a')]));
    const oldPublish = publishRef!;
    mockUid = null; view.rerender(tree());
    expect(screen.getByTestId('ids').props.children).toBe('empty');
    act(() => oldPublish([item('private-a')]));
    expect(screen.getByTestId('ids').props.children).toBe('empty');
    act(() => publishRef!([item('public-b')]));
    expect(screen.getByTestId('ids').props.children).toBe('public-b');
  });
  it('outside a provider reads as an empty list, and publish is a harmless no-op', () => {
    let ctx: ReturnType<typeof useFeedList> | null = null;
    function Probe() {
      ctx = useFeedList();
      return null;
    }
    render(<Probe />);
    expect(ctx!.items).toEqual([]);
    expect(() => ctx!.publish([item('a')])).not.toThrow();
  });

  it('a published list reaches readers in order', () => {
    render(
      <FeedListProvider>
        <Publisher />
        <Reader />
      </FeedListProvider>,
    );
    expect(screen.getByTestId('ids').props.children).toBe('empty');
    act(() => publishRef!([item('a'), item('b'), item('c')]));
    expect(screen.getByTestId('ids').props.children).toBe('a,b,c');
  });

  it('republishing the same id sequence does not re-render consumers', () => {
    render(
      <FeedListProvider>
        <Publisher />
        <Reader />
      </FeedListProvider>,
    );
    act(() => publishRef!([item('a'), item('b')]));
    const after = renders;
    // A fresh array with fresh objects but identical ids — exactly what a grid's effect produces.
    act(() => publishRef!([item('a'), item('b')]));
    expect(renders).toBe(after);
  });

  it('a reordered list is a real change and does publish', () => {
    render(
      <FeedListProvider>
        <Publisher />
        <Reader />
      </FeedListProvider>,
    );
    act(() => publishRef!([item('a'), item('b')]));
    act(() => publishRef!([item('b'), item('a')]));
    expect(screen.getByTestId('ids').props.children).toBe('b,a');
  });
});
