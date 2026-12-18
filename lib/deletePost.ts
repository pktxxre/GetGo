import { supabase } from './supabase';
import { forgetPendingPost } from './postRecovery';

/** Soft deletion is server-owned and idempotent. Never delete completion/XP history or
 * uploads here: a shared photo URL is not revoked by hiding a post (public Storage bucket). */
export async function deletePost(postId: string): Promise<void> {
  const { data: user, error: authError } = await supabase.auth.getUser();
  const uid = user?.user?.id;
  if (authError || !uid) throw new Error('must be signed in to remove a post');
  const { data, error } = await supabase.rpc('delete_post', { p_post_id: postId });
  if (error) throw error;
  if (data !== postId) throw new Error('could not confirm post removal');
  // An old uncertain-create reminder must not invite the author back to a removed post.
  // Failure is harmless: create_post retries return the deleted row, never resurrect it.
  try { await forgetPendingPost(uid, postId); } catch { /* local store unavailable */ }
}
