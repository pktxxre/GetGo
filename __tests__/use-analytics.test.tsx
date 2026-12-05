// The shell wiring for T19. What matters here is *how many times* each event fires: a
// kill/continue metric must not be sensitive to React re-rendering, and the identify join must
// actually fire on the sign-in that converts a cold visitor.
const mockTrackVisit = jest.fn().mockResolvedValue(undefined);
const mockIdentify = jest.fn().mockResolvedValue(undefined);
jest.mock('../lib/analytics', () => ({
  trackVisit: (...a: any[]) => mockTrackVisit(...a),
  identify: (...a: any[]) => mockIdentify(...a),
}));

const mockSession = jest.fn();
jest.mock('../lib/auth', () => ({ useSession: () => mockSession() }));

import { renderHook } from '@testing-library/react-native';
import { useAnalytics } from '../hooks/useAnalytics';

const signedOut = { session: null, initializing: false };
const signedIn = (id: string) => ({ session: { user: { id } }, initializing: false });

beforeEach(() => {
  mockTrackVisit.mockClear();
  mockIdentify.mockClear();
});

describe('useAnalytics', () => {
  it('records the arrival once the session has resolved', () => {
    mockSession.mockReturnValue(signedOut);
    renderHook(() => useAnalytics());
    expect(mockTrackVisit).toHaveBeenCalledTimes(1);
  });

  it('holds the visit until initializing settles, so a returning user is not counted early', () => {
    mockSession.mockReturnValue({ session: null, initializing: true });
    const { rerender } = renderHook(() => useAnalytics());
    expect(mockTrackVisit).not.toHaveBeenCalled();

    mockSession.mockReturnValue(signedOut);
    rerender(undefined);
    expect(mockTrackVisit).toHaveBeenCalledTimes(1);
  });

  it('does not re-count a visitor on re-render', () => {
    mockSession.mockReturnValue(signedOut);
    const { rerender } = renderHook(() => useAnalytics());
    rerender(undefined);
    rerender(undefined);
    expect(mockTrackVisit).toHaveBeenCalledTimes(1);
  });

  it('fires identify when a cold visitor signs in — the conversion join', () => {
    mockSession.mockReturnValue(signedOut);
    const { rerender } = renderHook(() => useAnalytics());
    expect(mockIdentify).not.toHaveBeenCalled();

    mockSession.mockReturnValue(signedIn('user-1'));
    rerender(undefined);
    expect(mockIdentify).toHaveBeenCalledWith('user-1');
    expect(mockIdentify).toHaveBeenCalledTimes(1);
  });

  it('identifies once per account, not once per render', () => {
    mockSession.mockReturnValue(signedIn('user-1'));
    const { rerender } = renderHook(() => useAnalytics());
    rerender(undefined);
    rerender(undefined);
    expect(mockIdentify).toHaveBeenCalledTimes(1);
  });

  it('re-identifies when the account changes — a genuinely different link', () => {
    mockSession.mockReturnValue(signedIn('user-1'));
    const { rerender } = renderHook(() => useAnalytics());

    mockSession.mockReturnValue(signedIn('user-2'));
    rerender(undefined);
    expect(mockIdentify).toHaveBeenNthCalledWith(1, 'user-1');
    expect(mockIdentify).toHaveBeenNthCalledWith(2, 'user-2');
  });
});
