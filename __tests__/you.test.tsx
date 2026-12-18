import { act, render, screen, fireEvent } from '@testing-library/react-native';
import type { FeedItem } from '../lib/feed';

// The self-profile's wiring: the grid for your own posts, the settings door, and the
// signed-out fallback. The query + RLS are lib/feed + pgTAP's job; the hook is stubbed.
const mockPush = jest.fn();
const mockReplace = jest.fn();
let mockFocus: () => void;
let mockBlur: (() => void) | undefined;
const mockRefresh = jest.fn();
const mockSavedRefresh = jest.fn();
jest.mock('expo-router', () => ({
  useFocusEffect: (cb: () => void | (() => void)) => { mockFocus = () => { mockBlur = cb() || undefined; }; },
  router: { push: (...a: any[]) => mockPush(...a), replace: (...a: any[]) => mockReplace(...a) },
  useRouter: () => ({ push: mockPush, replace: mockReplace, back: jest.fn(), canGoBack: () => false }),
}));

let mockSession: any;
jest.mock('../lib/auth', () => ({ useSession: () => ({ session: mockSession }) }));
jest.mock('../lib/profile', () => ({ fetchMyHandle: jest.fn().mockResolvedValue('scenic_route') }));
jest.mock('../hooks/useDelayedLoading', () => ({ useDelayedLoading: (v: boolean) => v }));

let mockState: { items: FeedItem[]; status: string; reload: jest.Mock };
const reload = jest.fn();
jest.mock('../hooks/useUserPosts', () => ({ useUserPosts: () => ({ ...mockState, refresh: mockRefresh }) }));

let mockSaved: { items: FeedItem[]; status: string; reload: jest.Mock };
const savedReload = jest.fn();
jest.mock('../hooks/useSavedQuests', () => ({ useSavedQuests: () => ({ ...mockSaved, refresh: mockSavedRefresh }) }));

// Stand in for the auth sheet so the signed-out branch is identifiable without its internals.
jest.mock('../components/auth/AuthSheet', () => ({ AuthSheet: () => null }));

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
  mockBlur = undefined;
  mockSession = { user: { id: 'u1' } };
  mockState = { items: [item('p1')], status: 'ready', reload };
  mockSaved = { items: [], status: 'idle', reload: savedReload };
  mockPush.mockClear();
  mockReplace.mockClear();
  reload.mockClear();
  mockRefresh.mockClear();
  mockSavedRefresh.mockClear();
  savedReload.mockClear();
});

describe('YouScreen (self profile)', () => {
  it('skips the initial focus, then quietly refreshes quests and already-loaded saves', async () => {
    mockSaved = { items: [], status: 'ready', reload: savedReload };
    render(<YouScreen />);
    await screen.findByText('@scenic_route');
    act(() => mockFocus());
    expect(mockRefresh).not.toHaveBeenCalled();
    act(() => mockFocus());
    expect(mockRefresh).toHaveBeenCalledTimes(1);
    expect(mockSavedRefresh).toHaveBeenCalledTimes(1);
  });

  it('focus refresh does not eagerly fetch an unvisited saved tab', async () => {
    render(<YouScreen />);
    await screen.findByText('@scenic_route');
    act(() => mockFocus()); act(() => mockFocus());
    expect(mockRefresh).toHaveBeenCalledTimes(1);
    expect(mockSavedRefresh).not.toHaveBeenCalled();
  });
  it('titles the page with your handle', async () => {
    render(<YouScreen />);
    expect(await screen.findByText('@scenic_route')).toBeTruthy();
  });

  it('the settings link opens the account surface', () => {
    render(<YouScreen />);
    fireEvent.press(screen.getByLabelText('settings'));
    expect(mockPush).toHaveBeenCalledWith('/settings');
  });

  it('shows a self-specific empty state when you have no quests', () => {
    mockState = { items: [], status: 'ready', reload };
    render(<YouScreen />);
    expect(screen.getByText('YOUR LOG IS EMPTY')).toBeTruthy();
  });

  it('a failed load offers retry wired to reload', () => {
    mockState = { items: [], status: 'error', reload };
    render(<YouScreen />);
    fireEvent.press(screen.getByText('try again'));
    expect(reload).toHaveBeenCalled();
  });

  it('the saved tab shows the saved collection, not your posts', () => {
    mockSaved = {
      items: [{ ...item('s1'), caption: 'swim the serpentine', ordinal: null }],
      status: 'ready',
      reload: savedReload,
    };
    render(<YouScreen />);
    fireEvent.press(screen.getByText('saved'));
    expect(screen.getByText('swim the serpentine')).toBeTruthy();
  });

  it('the saved tab has its own empty copy', () => {
    mockSaved = { items: [], status: 'ready', reload: savedReload };
    render(<YouScreen />);
    fireEvent.press(screen.getByText('saved'));
    expect(screen.getByText('NO SAVED QUESTS TO SHOW')).toBeTruthy();
  });

  it('signed-out renders the auth sheet, not the grid', () => {
    mockSession = null;
    render(<YouScreen />);
    expect(screen.queryByText('did a thing')).toBeNull();
  });
});

it('opens bookmark management from the selected saved tab, even without any visible saved sources', async () => {
  mockSaved = { items: [], status: 'ready', reload: savedReload };
  render(<YouScreen />); await screen.findByText('@scenic_route');
  expect(screen.queryByText('manage saved quests')).toBeNull();
  fireEvent.press(screen.getByText('saved'));
  fireEvent.press(screen.getByRole('button', { name: 'manage saved quests' }));
  expect(mockPush).toHaveBeenCalledWith('/saved');
});

it('ignores background pager zero-offset events and keeps the selected saved tab on return', async () => {
  render(<YouScreen />); await screen.findByText('@scenic_route');
  act(() => mockFocus());
  fireEvent.press(screen.getByText('saved'));
  act(() => mockBlur?.());
  const pager = screen.UNSAFE_getAllByProps({ pagingEnabled: true })[0];
  fireEvent(pager, 'momentumScrollEnd', { nativeEvent: { contentOffset: { x: 0, y: 0 } } });
  expect(screen.getByRole('tab', { name: 'saved' }).props.accessibilityState.selected).toBe(true);
  act(() => mockFocus());
  expect(screen.getByRole('tab', { name: 'saved' }).props.accessibilityState.selected).toBe(true);
  fireEvent(pager, 'momentumScrollEnd', { nativeEvent: { contentOffset: { x: 0, y: 0 } } });
  expect(screen.getByRole('tab', { name: 'quests' }).props.accessibilityState.selected).toBe(true);
});
