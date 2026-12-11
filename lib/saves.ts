import { supabase } from './supabase';

/**
 * Saving a quest = a row in `saves` targeting a quest TEMPLATE (not a post). RLS gates it to
 * the signed-in user (`saves_own_insert`), so a save needs an identity — which is exactly the
 * point the web funnel captures one.
 *
 * A first-of-its-kind post mints a template via the idempotent RPC before saving. Removing
 * a save only removes the caller's template bookmark, never the post/completion or XP.
 */

/**
 * Mint (or fetch) the quest template for a first-of-its-kind post, so it can be saved (015).
 * Idempotent and concurrency-safe server-side: returns the existing template_id if the post
 * already has one, otherwise mints `origin='user'` and backfills the origin post as the 1st
 * ever. Only called when a post's `templateId` is null; a curated/templated post saves directly.
 */
export async function mintTemplateFromPost(postId: string): Promise<string> {
  const { data, error } = await supabase.rpc('mint_template_from_post', { p_post_id: postId });
  if (error) throw error;
  return data as string;
}

/** Idempotent: saving twice is a no-op (unique user_id+template_id). Returns nothing on success. */
export async function saveQuest(userId: string, templateId: string): Promise<void> {
  const { error } = await supabase
    .from('saves')
    .upsert({ user_id: userId, template_id: templateId }, { onConflict: 'user_id,template_id', ignoreDuplicates: true });
  if (error) throw error;
}

/** Idempotent removal of only this user's bookmark. The own-row DELETE policy is in 005. */
export async function unsaveQuest(userId: string, templateId: string): Promise<void> {
  const { error } = await supabase.from('saves').delete().eq('user_id', userId).eq('template_id', templateId);
  if (error) throw error;
}

/** Whether this user has already saved this template — drives the stamp being present on load. */
export async function isSaved(userId: string, templateId: string): Promise<boolean> {
  const { count, error } = await supabase
    .from('saves')
    .select('*', { count: 'exact', head: true })
    .eq('user_id', userId)
    .eq('template_id', templateId);
  if (error) throw error;
  return (count ?? 0) > 0;
}
