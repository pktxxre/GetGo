import { supabase } from './supabase';

export type BlockedAccount = { id: string; handle: string | null };
export type BlockedAccountsPage = { accounts: BlockedAccount[]; next: string | null };

/** Own-row RLS still applies, including to the explicit owner filter. Order by the stable
 * blocked UUID, not an offset: removing a row must not skip the next page's first account.
 * Look ahead one row so an exactly-full final page doesn't offer a dead-end load-more. */
export async function fetchBlockedAccounts(
  blockerId: string,
  { after, limit = 30 }: { after?: string; limit?: number } = {},
): Promise<BlockedAccountsPage> {
  const pageSize = Number.isInteger(limit) && limit > 0 ? Math.min(limit, 100) : 30;
  let query = supabase.from('blocks')
    .select('blocked_id,account:users!blocks_blocked_id_fkey(handle)')
    .eq('blocker_id', blockerId)
    .order('blocked_id', { ascending: true })
    .limit(pageSize + 1);
  if (after) query = query.gt('blocked_id', after);
  const { data, error } = await query;
  if (error) throw error;
  const rows = (data ?? []) as unknown as { blocked_id: string; account: { handle: string | null } | null }[];
  const page = rows.slice(0, pageSize);
  return {
    accounts: page.map((row) => ({ id: row.blocked_id, handle: row.account?.handle ?? null })),
    next: rows.length > pageSize ? page[page.length - 1].blocked_id : null,
  };
}

/**
 * Blocking a user (App Store Guideline 1.2 — the block half; reporting is the other, lib/reports).
 * The DB (025) enforces the rules via RLS: you block as yourself, never yourself, once per pair,
 * and a blocked author's posts drop out of your feed/profile/detail through the posts read policy.
 * A block is a viewer-side hide, not a takedown — the content stays public to everyone else — and
 * it's reversible (unblock). The client only expresses intent.
 */

/** Are you currently blocking this user? Drives the block/unblock control on their profile. */
export async function fetchIsBlocked(blockerId: string, blockedId: string): Promise<boolean> {
  const { data, error } = await supabase
    .from('blocks')
    .select('blocked_id')
    .eq('blocker_id', blockerId)
    .eq('blocked_id', blockedId)
    .maybeSingle();
  if (error) throw error;
  return data != null;
}

/**
 * Block a user. Idempotent: an upsert that ignores the duplicate, so blocking someone you've
 * already blocked is a no-op rather than a unique-violation error (025 PK is (blocker, blocked)).
 */
export async function blockUser(blockerId: string, blockedId: string): Promise<void> {
  const { error } = await supabase
    .from('blocks')
    .upsert({ blocker_id: blockerId, blocked_id: blockedId }, { onConflict: 'blocker_id,blocked_id', ignoreDuplicates: true });
  if (error) throw error;
}

/** Unblock a user — their posts return to your feed (025 `blocks_own_delete`). */
export async function unblockUser(blockerId: string, blockedId: string): Promise<void> {
  const { error } = await supabase
    .from('blocks')
    .delete()
    .eq('blocker_id', blockerId)
    .eq('blocked_id', blockedId);
  if (error) throw error;
}
