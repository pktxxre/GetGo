import { fetchUserPostsPage, type PostCursor } from '../lib/feed';
import { usePostList } from './usePostList';

const loadUserPosts = (id: string, after?: PostCursor) => after ? fetchUserPostsPage(id, { after }) : fetchUserPostsPage(id);

/** Profile posts: eager first page, stable continuation and quiet loaded-window refresh. */
export function useUserPosts(userId: string | undefined) {
  return usePostList(userId, true, loadUserPosts);
}
