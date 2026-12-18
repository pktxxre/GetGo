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

/** Idempotent: saving twice preserves the existing row AND its original server date.
 * DO NOTHING returns no row on conflict, so read back after either insert or retry. A failed
 * confirmation remains retryable; never manufacture a date from the device clock. */
export async function saveQuest(userId: string, templateId: string): Promise<string> {
  const { error } = await supabase
    .from('saves')
    .upsert({ user_id: userId, template_id: templateId }, { onConflict: 'user_id,template_id', ignoreDuplicates: true });
  if (error) throw error;
  const savedAt = await getSavedAt(userId, templateId);
  if (!savedAt) throw new Error('Could not confirm the saved quest.');
  return savedAt;
}

/** Idempotent removal of only this user's bookmark. The own-row DELETE policy is in 005. */
export async function unsaveQuest(userId: string, templateId: string): Promise<void> {
  const { error } = await supabase.from('saves').delete().eq('user_id', userId).eq('template_id', templateId);
  if (error) throw error;
}

/** The bookmark's server timestamp, or null if absent. RLS and both filters scope the read. */
export async function getSavedAt(userId: string, templateId: string): Promise<string | null> {
  const { data, error } = await supabase
    .from('saves')
    .select('created_at')
    .eq('user_id', userId)
    .eq('template_id', templateId)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  if (typeof data.created_at !== 'string' || !Number.isFinite(Date.parse(data.created_at))) {
    throw new Error('Invalid saved quest date.');
  }
  return data.created_at;
}
