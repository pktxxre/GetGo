import type { ReactNode } from 'react';
import type { AuthChangeEvent, Session } from '@supabase/supabase-js';
import { act, renderHook } from '@testing-library/react-native';

const mockGetSession = jest.fn();
const mockSubscribe = jest.fn();
const mockSignOut = jest.fn();
const mockSend = jest.fn();
const mockVerify = jest.fn();
jest.mock('../lib/supabase', () => ({ supabase: { auth: {
  getSession: (...args: unknown[]) => mockGetSession(...args),
  onAuthStateChange: (...args: unknown[]) => mockSubscribe(...args),
  signOut: (...args: unknown[]) => mockSignOut(...args),
  signInWithOtp: (...args: unknown[]) => mockSend(...args),
  verifyOtp: (...args: unknown[]) => mockVerify(...args),
} } }));
import { SessionProvider, useSession } from '../lib/auth';

type Listener = (event: AuthChangeEvent, session: Session | null) => void;
const listeners: Listener[] = [];
const unsubscribes: jest.Mock[] = [];
const session = (id: string, token = id) => ({ user: { id }, access_token: token }) as Session;
const wrapper = ({ children }: { children: ReactNode }) => <SessionProvider>{children}</SessionProvider>;
let finishBootstrap: (value: { data: { session: Session | null } }) => void;

beforeEach(() => {
  listeners.length = 0;
  unsubscribes.length = 0;
  mockGetSession.mockReset().mockImplementation(() => new Promise((resolve) => { finishBootstrap = resolve; }));
  mockSubscribe.mockReset().mockImplementation((listener: Listener) => {
    listeners.push(listener);
    const unsubscribe = jest.fn();
    unsubscribes.push(unsubscribe);
    return { data: { subscription: { unsubscribe } } };
  });
  mockSignOut.mockReset().mockResolvedValue({ error: null });
  mockSend.mockReset().mockResolvedValue({ error: null });
  mockVerify.mockReset().mockResolvedValue({ error: null });
});

it.each([session('returning'), null])('settles restoration from INITIAL_SESSION (%j), without a competing startup query', async (initial) => {
  const { result } = renderHook(useSession, { wrapper });
  expect(result.current.initializing).toBe(true);
  act(() => listeners[0]('INITIAL_SESSION', initial));
  expect(result.current).toMatchObject({ session: initial, initializing: false });
  expect(mockGetSession).not.toHaveBeenCalled();
});

it.each(['SIGNED_IN', 'SIGNED_OUT'] as const)('a late startup read cannot overwrite %s', async (event) => {
  const { result } = renderHook(useSession, { wrapper });
  const next = event === 'SIGNED_IN' ? session('new-account') : null;
  act(() => listeners[0](event, next));
  // The old implementation's independent getSession may finish after an auth transition.
  if (mockGetSession.mock.calls.length) {
    await act(async () => finishBootstrap({ data: { session: session('old-account') } }));
  }
  expect(result.current).toMatchObject({ session: next, initializing: false });
});

it.each(['SIGNED_IN', 'SIGNED_OUT', 'TOKEN_REFRESHED'] as const)('an INITIAL_SESSION snapshot cannot rewind a newer %s event', (event) => {
  const { result } = renderHook(useSession, { wrapper });
  const next = event === 'SIGNED_OUT' ? null : session('current', 'fresh-token');
  act(() => listeners[0](event, next));
  act(() => listeners[0]('INITIAL_SESSION', session('stale', 'stale-token')));
  expect(result.current).toMatchObject({ session: next, initializing: false });
});

it('continues accepting account transitions and token refreshes after restoration', () => {
  const { result } = renderHook(useSession, { wrapper });
  act(() => listeners[0]('INITIAL_SESSION', session('a', 'old-token')));
  act(() => listeners[0]('TOKEN_REFRESHED', session('a', 'new-token')));
  expect(result.current.session?.access_token).toBe('new-token');
  act(() => listeners[0]('SIGNED_OUT', null));
  expect(result.current.session).toBeNull();
  act(() => listeners[0]('SIGNED_IN', session('b')));
  expect(result.current.session?.user.id).toBe('b');
});

it('unsubscribes when the provider unmounts', () => {
  const { unmount } = renderHook(useSession, { wrapper });
  unmount();
  expect(unsubscribes[0]).toHaveBeenCalledTimes(1);
});

it('propagates sign-out failure and preserves the last confirmed identity until an auth event', async () => {
  const { result } = renderHook(useSession, { wrapper });
  act(() => listeners[0]('INITIAL_SESSION', session('a')));
  mockSignOut.mockResolvedValueOnce({ error: new Error('offline') });
  await expect(result.current.signOut()).rejects.toThrow('offline');
  expect(result.current.session?.user.id).toBe('a');
  await result.current.signOut();
  expect(result.current.session?.user.id).toBe('a'); // no optimistic identity manipulation
  act(() => listeners[0]('SIGNED_OUT', null));
  expect(result.current.session).toBeNull();
});

it('keeps OTP arguments trimmed and errors visible to the auth sheet', async () => {
  const { result } = renderHook(useSession, { wrapper });
  await result.current.sendCode(' me@example.com ');
  expect(mockSend).toHaveBeenCalledWith({ email: 'me@example.com', options: { shouldCreateUser: true } });
  mockVerify.mockResolvedValueOnce({ error: new Error('bad code') });
  await expect(result.current.verifyCode(' me@example.com ', ' 123456 ')).rejects.toThrow('bad code');
  expect(mockVerify).toHaveBeenCalledWith({ email: 'me@example.com', token: '123456', type: 'email' });
});

it('returns the verified identity without becoming a second session source', async () => {
  const { result } = renderHook(useSession, { wrapper });
  mockVerify.mockResolvedValueOnce({ data: { user: { id: 'verified' }, session: session('verified') }, error: null });
  expect(await result.current.verifyCode('me@example.com', '123456')).toBe('verified');
  expect(result.current.session).toBeNull();
  act(() => listeners[0]('SIGNED_IN', session('verified')));
  expect(result.current.session?.user.id).toBe('verified');
});

it('does not accept a code reply without a matching usable session identity', async () => {
  const { result } = renderHook(useSession, { wrapper });
  mockVerify.mockResolvedValueOnce({ data: { user: { id: 'a' }, session: null }, error: null });
  await expect(result.current.verifyCode('me@example.com', '123456')).rejects.toThrow('verification did not establish a session');
  mockVerify.mockResolvedValueOnce({ data: { user: { id: 'a' }, session: session('b') }, error: null });
  await expect(result.current.verifyCode('me@example.com', '123456')).rejects.toThrow('verification did not establish a session');
});
