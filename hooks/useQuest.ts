import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchQuest, type QuestDetail } from '../lib/quest';
import { useViewerScope } from './useViewerScope';

export type QuestStatus = 'loading' | 'ready' | 'notFound' | 'error';
type State = { scope: string; quest: QuestDetail | null; status: QuestStatus };

/** Recheck RLS on viewer changes, even for an unchanged route. Never display an old
 * viewer's quest while the new query is pending, fails, or arrives out of order. */
export function useQuest(id: string | undefined) {
  const viewer = useViewerScope();
  const scope = JSON.stringify([viewer.key, id]);
  const [state, setState] = useState<State>({ scope, quest: null, status: 'loading' });
  const identity = useRef(scope);
  identity.current = scope;
  const alive = useRef(true);
  const sequence = useRef(0);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; sequence.current++; };
  }, []);

  const load = useCallback(async () => {
    if (!alive.current || identity.current !== scope || !viewer.ready) return;
    const request = ++sequence.current;
    if (!id) { setState({ scope, quest: null, status: 'notFound' }); return; }
    setState({ scope, quest: null, status: 'loading' });
    try {
      const quest = await fetchQuest(id);
      if (alive.current && identity.current === scope && sequence.current === request) {
        setState({ scope, quest, status: quest ? 'ready' : 'notFound' });
      }
    } catch {
      if (alive.current && identity.current === scope && sequence.current === request) setState({ scope, quest: null, status: 'error' });
    }
  }, [scope, id, viewer.ready]);
  useEffect(() => { void load(); }, [load]);

  const visible = viewer.ready && state.scope === scope ? state : { quest: null, status: 'loading' as const };
  return { quest: visible.quest, status: visible.status, reload: load };
}
