import { act, fireEvent, render, renderHook, screen, userEvent, waitFor } from '@testing-library/react-native';
const mockFetch = jest.fn();
const mockUnblock = jest.fn();
const mockReplace = jest.fn();
let mockOwner: string | undefined = 'me';
let mockInitializing = false;
jest.mock('../lib/auth', () => ({ useSession: () => ({ session: mockOwner ? { user: { id: mockOwner } } : null, initializing: mockInitializing }) }));
jest.mock('expo-router', () => ({ router: { replace: (...args: unknown[]) => mockReplace(...args) }, useRouter: () => ({ canGoBack: () => false, replace: mockReplace }) }));
jest.mock('../lib/blocks', () => ({ fetchBlockedAccounts: (...args: unknown[]) => mockFetch(...args), unblockUser: (...args: unknown[]) => mockUnblock(...args) }));
import BlockedAccountsScreen from '../app/blocked';
import { useBlockedAccounts } from '../hooks/useBlockedAccounts';
import type { BlockedAccount } from '../lib/blocks';

const a = { id: 'a', handle: 'alice' };
const b = { id: 'b', handle: 'bea' };
const page = (accounts: BlockedAccount[] = [a], next: string | null = null) => ({ accounts, next });
beforeEach(() => {
  mockOwner = 'me'; mockInitializing = false;
  mockFetch.mockReset().mockResolvedValue(page());
  mockUnblock.mockReset().mockResolvedValue(undefined);
  mockReplace.mockReset();
});

it('waits for auth restoration, and redirects an anonymous deep link without reading blocks', () => {
  mockOwner = undefined; mockInitializing = true;
  const view = render(<BlockedAccountsScreen />);
  expect(mockReplace).not.toHaveBeenCalled();
  expect(mockFetch).not.toHaveBeenCalled();
  mockInitializing = false;
  view.rerender(<BlockedAccountsScreen />);
  expect(mockReplace).toHaveBeenCalledWith('/');
  expect(mockFetch).not.toHaveBeenCalled();
});

it('confirms explicitly, cancels without writing, then removes only the acknowledged account', async () => {
  const user = userEvent.setup();
  mockFetch.mockResolvedValue(page([a, b]));
  render(<BlockedAccountsScreen />);
  await user.press(await screen.findByLabelText('unblock @alice'));
  expect(screen.getByText(/unblock @alice\?/)).toBeTruthy();
  expect(mockUnblock).not.toHaveBeenCalled();
  await user.press(screen.getByText('keep blocked'));
  expect(screen.queryByText(/unblock @alice\?/)).toBeNull();
  await user.press(screen.getByLabelText('unblock @alice'));
  await user.press(screen.getByLabelText('unblock @alice'));
  await waitFor(() => expect(screen.queryByText('@alice')).toBeNull());
  expect(screen.getByText('@bea')).toBeTruthy();
  expect(mockUnblock).toHaveBeenCalledWith('me', 'a');
});

it('retains an uncertain unblock for the same DELETE retry, with no misleading cancellation', async () => {
  mockUnblock.mockRejectedValueOnce(new Error('lost response'));
  render(<BlockedAccountsScreen />);
  fireEvent.press(await screen.findByLabelText('unblock @alice'));
  fireEvent.press(screen.getByLabelText('unblock @alice'));
  expect(await screen.findByText('couldn’t confirm unblocking — try again.')).toBeTruthy();
  expect(screen.getByText('@alice')).toBeTruthy();
  expect(screen.queryByText('keep blocked')).toBeNull();
  fireEvent.press(screen.getByLabelText('unblock @alice'));
  expect(await screen.findByText('NO BLOCKED ACCOUNTS')).toBeTruthy();
  expect(mockUnblock.mock.calls).toEqual([['me', 'a'], ['me', 'a']]);
});

it('coalesces pending unblock taps and does not remove a row before acknowledgement', async () => {
  let finish!: () => void;
  mockUnblock.mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; }));
  render(<BlockedAccountsScreen />);
  fireEvent.press(await screen.findByLabelText('unblock @alice'));
  act(() => { fireEvent.press(screen.getByLabelText('unblock @alice')); fireEvent.press(screen.getByLabelText('unblock @alice')); });
  expect(mockUnblock).toHaveBeenCalledTimes(1);
  expect(screen.getByText('@alice')).toBeTruthy();
  expect(screen.getByText('unblocking…')).toBeTruthy();
  await act(async () => finish());
  expect(screen.getByText('NO BLOCKED ACCOUNTS')).toBeTruthy();
});

it('offers a truthful fallback for an account with no readable handle', async () => {
  mockFetch.mockResolvedValue(page([{ id: 'no-handle', handle: null }]));
  render(<BlockedAccountsScreen />);
  expect(await screen.findByText('account without a handle')).toBeTruthy();
  expect(screen.getByLabelText('unblock account without a handle')).toBeTruthy();
});

it('has an initial read retry and a working cold-link escape to settings', async () => {
  mockFetch.mockRejectedValueOnce(new Error('offline'));
  render(<BlockedAccountsScreen />);
  expect(await screen.findByText('couldn’t load your blocked accounts — try again.')).toBeTruthy();
  expect(screen.queryByText('NO BLOCKED ACCOUNTS')).toBeNull();
  fireEvent.press(screen.getByText('try again'));
  expect(await screen.findByText('@alice')).toBeTruthy();
  fireEvent.press(screen.getByLabelText('go back'));
  expect(mockReplace).toHaveBeenCalledWith('/settings');
});

it('clears names, confirmation and late outcomes on an account switch', async () => {
  let finish!: () => void;
  mockUnblock.mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; }));
  const view = render(<BlockedAccountsScreen />);
  fireEvent.press(await screen.findByLabelText('unblock @alice'));
  fireEvent.press(screen.getByLabelText('unblock @alice'));
  mockOwner = 'new-owner'; mockFetch.mockResolvedValueOnce(page([b]));
  view.rerender(<BlockedAccountsScreen />);
  expect(screen.queryByText('@alice')).toBeNull();
  expect(screen.queryByText(/unblock @alice\?/)).toBeNull();
  expect(await screen.findByText('@bea')).toBeTruthy();
  await act(async () => finish());
  expect(screen.getByText('@bea')).toBeTruthy();
  expect(mockFetch).toHaveBeenLastCalledWith('new-owner');
});

it('keeps loaded rows after a page failure and retries the same stable cursor', async () => {
  mockFetch.mockResolvedValueOnce(page([a], 'a')).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(page([b]));
  render(<BlockedAccountsScreen />);
  fireEvent.press(await screen.findByLabelText('load more blocked accounts'));
  expect(await screen.findByText('couldn’t load more accounts — try again.')).toBeTruthy();
  expect(screen.getByText('@alice')).toBeTruthy();
  fireEvent.press(screen.getByLabelText('load more blocked accounts'));
  expect(await screen.findByText('@bea')).toBeTruthy();
  expect(screen.getByText('@alice')).toBeTruthy();
  expect(screen.queryByLabelText('load more blocked accounts')).toBeNull();
  expect(mockFetch.mock.calls).toEqual([['me'], ['me', { after: 'a' }], ['me', { after: 'a' }]]);
});

it('coalesces page requests, deduplicates replies, and invalidates a page containing a confirmed removal', async () => {
  let finish!: (value: ReturnType<typeof page>) => void;
  mockFetch.mockResolvedValueOnce(page([a], 'a')).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  const { result } = renderHook(() => useBlockedAccounts('me'));
  await waitFor(() => expect(result.current.status).toBe('ready'));
  let request!: Promise<void>;
  act(() => { request = result.current.loadMore(); void result.current.loadMore(); });
  expect(mockFetch).toHaveBeenCalledTimes(2);
  act(() => result.current.removed('a'));
  await act(async () => { finish(page([a, b])); await request; });
  expect(result.current.accounts).toEqual([]);
  expect(result.current.next).toBe('a'); // retry still starts after the same server cursor
  mockFetch.mockResolvedValueOnce(page([b, b]));
  await act(async () => { await result.current.loadMore(); });
  expect(result.current.accounts).toEqual([b]);
});

it('rejects old account queries and stale captured callbacks even when the new read fails', async () => {
  let finish!: (value: ReturnType<typeof page>) => void;
  mockFetch.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; })).mockRejectedValueOnce(new Error('offline'));
  const { result, rerender } = renderHook(({ owner }: { owner: string }) => useBlockedAccounts(owner), { initialProps: { owner: 'me' } });
  const oldReload = result.current.reload;
  rerender({ owner: 'other' });
  await waitFor(() => expect(result.current.status).toBe('error'));
  await act(async () => { finish(page()); await oldReload(); });
  expect(result.current.accounts).toEqual([]);
  expect(result.current.status).toBe('error');
  expect(mockFetch).toHaveBeenCalledTimes(2);
});
