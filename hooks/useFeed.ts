import { fetchFeedPage, type PostCursor } from '../lib/feed';
import { usePostList } from './usePostList';

const loadFeed = (_id: string, after?: PostCursor) => fetchFeedPage(after ? { after } : undefined);

/** Feed rows can include the viewer's private posts. Change viewer → clear immediately;
 * same-viewer quiet refresh → retain ready content if the network fails. */
export function useFeed() {
  return usePostList('time-feed', true, loadFeed);
}
