import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchBlockedAccounts, type BlockedAccount } from '../lib/blocks';

type State = {
  owner: string; accounts: BlockedAccount[]; status: 'loading' | 'ready' | 'error';
  next: string | null; loadingMore: boolean; moreError: boolean;
};
const empty = (owner: string): State => ({ owner, accounts: [], status: 'loading', next: null, loadingMore: false, moreError: false });

/** Mounted only after auth restoration. Identity and request guards still apply independently
 * of the route's account key, so old callbacks/pages cannot restore a removed block row. */
export function useBlockedAccounts(owner: string) {
  const [state, setState] = useState<State>(() => empty(owner));
  const stateRef = useRef(state);
  stateRef.current = state;
  const currentOwner = useRef(owner);
  currentOwner.current = owner;
  const alive = useRef(true);
  const version = useRef(0);
  const moreFlight = useRef<object | null>(null);
  useEffect(() => { alive.current = true; return () => { alive.current = false; version.current++; }; }, []);

  const reload = useCallback(async () => {
    if (!alive.current || currentOwner.current !== owner) return;
    const request = ++version.current;
    moreFlight.current = null;
    setState(empty(owner));
    try {
      const page = await fetchBlockedAccounts(owner);
      if (alive.current && currentOwner.current === owner && version.current === request) {
        setState({ owner, ...page, status: 'ready', loadingMore: false, moreError: false });
      }
    } catch {
      if (alive.current && currentOwner.current === owner && version.current === request) {
        setState({ ...empty(owner), status: 'error' });
      }
    }
  }, [owner]);
  useEffect(() => { void reload(); }, [reload]);

  const loadMore = useCallback(async () => {
    const current = stateRef.current;
    if (!alive.current || currentOwner.current !== owner || current.owner !== owner || current.status !== 'ready' || !current.next || moreFlight.current) return;
    const operation = {};
    moreFlight.current = operation;
    const request = ++version.current;
    setState((prev) => ({ ...prev, loadingMore: true, moreError: false }));
    try {
      const page = await fetchBlockedAccounts(owner, { after: current.next });
      if (alive.current && currentOwner.current === owner && version.current === request) {
        setState((prev) => {
          const seen = new Set(prev.accounts.map((account) => account.id));
          const additions = page.accounts.filter((account) => {
            if (seen.has(account.id)) return false;
            seen.add(account.id);
            return true;
          });
          return { ...prev, accounts: [...prev.accounts, ...additions], next: page.next, loadingMore: false, moreError: false };
        });
      }
    } catch {
      if (alive.current && currentOwner.current === owner && version.current === request) {
        setState((prev) => ({ ...prev, loadingMore: false, moreError: true }));
      }
    } finally {
      if (moreFlight.current === operation) moreFlight.current = null;
    }
  }, [owner]);

  const removed = useCallback((id: string) => {
    if (!alive.current || currentOwner.current !== owner) return;
    version.current++; // Any older list/page reply may still contain the now-unblocked account.
    moreFlight.current = null;
    setState((prev) => ({ ...prev, accounts: prev.accounts.filter((account) => account.id !== id), loadingMore: false, moreError: false }));
  }, [owner]);

  return { ...(state.owner === owner ? state : empty(owner)), reload, loadMore, removed };
}
