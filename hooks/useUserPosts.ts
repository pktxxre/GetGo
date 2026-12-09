import { fetchUserPosts } from '../lib/feed';
import { usePostList } from './usePostList';

/** Profile posts: eager first load, manual retry and quiet focus refresh. */
export function useUserPosts(userId: string | undefined) {
  return usePostList(userId, true, fetchUserPosts);
}
