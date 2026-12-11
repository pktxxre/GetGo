import { useCallback, useEffect, useRef, useState } from 'react';
import { isSaved, mintTemplateFromPost, saveQuest, unsaveQuest } from '../lib/saves';
import { publishSaveChange, subscribeSaveChanges } from '../lib/saveChanges';

type State = { scope: string; saved: boolean; busy: boolean; pendingRemoval: boolean; error: 'read' | 'save' | 'remove' | null };

/** One account's bookmark on one quest. Explicit save/remove intents never toggle on retry;
 * an old read cannot overwrite a completed action, nor can an old account's reply update UI. */
export function useQuestSave(userId: string | undefined, postId: string, templateId: string | null) {
  const scope = `${userId ?? ''}:${postId}`;
  const currentScope = useRef(scope);
  currentScope.current = scope;
  const alive = useRef(true);
  const revision = useRef(0);
  const target = useRef({ scope, templateId });
  const flight = useRef<{ scope: string } | null>(null);
  const [state, setState] = useState<State>({ scope, saved: false, busy: false, pendingRemoval: false, error: null });
  const currentState = useRef(state);
  currentState.current = state;
  useEffect(() => { alive.current = true; return () => { alive.current = false; revision.current++; }; }, []);
  const current = (key: string, version: number) => alive.current && currentScope.current === key && revision.current === version;

  const check = useCallback(async () => {
    if (!alive.current || currentScope.current !== scope || flight.current?.scope === scope) return;
    const version = ++revision.current;
    if (target.current.scope !== scope) target.current = { scope, templateId };
    else if (templateId) target.current.templateId = templateId;
    const tid = target.current.templateId;
    setState((prev) => ({ scope, saved: prev.scope === scope && prev.saved, busy: false, pendingRemoval: prev.scope === scope && prev.pendingRemoval, error: null }));
    if (!userId || !tid) return;
    try {
      const saved = await isSaved(userId, tid);
      if (current(scope, version)) setState({ scope, saved, busy: false, pendingRemoval: false, error: null });
    } catch {
      if (current(scope, version)) setState((prev) => ({ ...prev, error: 'read' }));
    }
  }, [scope, userId, templateId]);
  useEffect(() => { void check(); }, [check]);
  useEffect(() => subscribeSaveChanges((change) => {
    if (!alive.current || currentScope.current !== scope || change.userId !== userId || flight.current?.scope === scope) return;
    const tid = target.current.scope === scope ? target.current.templateId : templateId;
    if (change.templateId !== tid) return;
    revision.current++; // Invalidate a read started before another page's confirmed mutation.
    setState({ scope, saved: change.saved, busy: false, pendingRemoval: false, error: null });
  }), [scope, userId, templateId]);

  const save = async (authedUserId = userId): Promise<void> => {
    const key = `${authedUserId ?? ''}:${postId}`;
    if (!alive.current || !authedUserId || !postId || currentScope.current !== key || flight.current?.scope === key) return;
    if (currentState.current.scope === key && (currentState.current.saved || currentState.current.pendingRemoval)) return;
    const operation = { scope: key };
    flight.current = operation;
    const version = ++revision.current;
    setState({ scope: key, saved: false, busy: true, pendingRemoval: false, error: null });
    try {
      const tid = (target.current.scope === key ? target.current.templateId : templateId) ?? await mintTemplateFromPost(postId);
      if (!current(key, version)) return;
      target.current = { scope: key, templateId: tid };
      await saveQuest(authedUserId, tid);
      publishSaveChange({ userId: authedUserId, templateId: tid, saved: true });
      if (current(key, version)) setState({ scope: key, saved: true, busy: false, pendingRemoval: false, error: null });
    } catch {
      if (current(key, version)) setState({ scope: key, saved: false, busy: false, pendingRemoval: false, error: 'save' });
    } finally {
      if (flight.current === operation) flight.current = null;
    }
  };

  const remove = async (): Promise<void> => {
    const tid = target.current.scope === scope ? target.current.templateId : templateId;
    if (!alive.current || currentScope.current !== scope || !userId || !tid || flight.current?.scope === scope || currentState.current.scope !== scope || !currentState.current.saved) return;
    const operation = { scope };
    flight.current = operation;
    const version = ++revision.current;
    setState({ scope, saved: true, busy: true, pendingRemoval: true, error: null });
    try {
      await unsaveQuest(userId, tid);
      publishSaveChange({ userId, templateId: tid, saved: false });
      if (current(scope, version)) setState({ scope, saved: false, busy: false, pendingRemoval: false, error: null });
    } catch {
      // The DELETE may already have committed. Keep retry aimed at DELETE, not a save toggle.
      if (current(scope, version)) setState({ scope, saved: true, busy: false, pendingRemoval: true, error: 'remove' });
    } finally {
      if (flight.current === operation) flight.current = null;
    }
  };

  const visible = state.scope === scope ? state : { scope, saved: false, busy: false, pendingRemoval: false, error: null };
  return { ...visible, save, remove, check };
}
