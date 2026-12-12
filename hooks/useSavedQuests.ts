import { fetchSavedQuests } from '../lib/feed';
import { usePostList } from './usePostList';

const loadSaved = (id: string) => fetchSavedQuests(id);

/** Saved templates load lazily, once selected; refresh updates their visible source posts. */
export function useSavedQuests(userId: string | undefined, enabled: boolean) {
  return usePostList(userId, enabled, loadSaved);
}
