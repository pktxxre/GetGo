import { supabase } from './supabase';
import { getSavedAt } from './saves';
import { timestampCursorFilter, type TimestampCursor } from './cursors';

export type SavedBookmark = { id: string; templateId: string; title: string | null; createdAt: string };
export type BookmarkPage = { bookmarks: SavedBookmark[]; next: TimestampCursor | null };

/** All OWN bookmarks, not only those with a visible source. The public template supplies its
 * title; no source-post content, photo, author, location or reason for unavailability is read. */
export async function fetchSavedBookmarks(owner: string, { after, limit = 30 }: { after?: TimestampCursor; limit?: number } = {}): Promise<BookmarkPage> {
  const size = Number.isInteger(limit) && limit > 0 ? Math.min(limit, 100) : 30;
  const filter = after ? timestampCursorFilter(after, 'save') : null;
  let query = supabase.from('saves').select('id,template_id,created_at,template:quest_templates(title)')
    .eq('user_id', owner).order('created_at', { ascending: false }).order('id', { ascending: false }).limit(size + 1);
  if (filter) query = query.or(filter);
  const { data, error } = await query;
  if (error) throw error;
  const rows = (data ?? []) as unknown as { id: string; template_id: string; created_at: string; template: { title: string } | null }[];
  const page = rows.slice(0, size);
  const last = page[page.length - 1];
  return {
    bookmarks: page.map((row) => {
      if (!Number.isFinite(Date.parse(row.created_at))) throw new Error('Invalid bookmark date.');
      return { id: row.id, templateId: row.template_id, title: row.template?.title ?? null, createdAt: row.created_at };
    }),
    next: rows.length > size ? { createdAt: last.created_at, id: last.id } : null,
  };
}

/** Remove this exact saved row. A retry must not erase a later explicit resave (new row ID).
 * Confirm current template state before notifying mounted quest pages: a newer bookmark keeps
 * its real date/stamp. A failed readback remains an uncertain outcome with the same-ID retry. */
export async function removeSavedBookmark(owner: string, bookmark: Pick<SavedBookmark, 'id' | 'templateId'>): Promise<string | null> {
  const { error } = await supabase.from('saves').delete().eq('user_id', owner)
    .eq('id', bookmark.id).eq('template_id', bookmark.templateId);
  if (error) throw error;
  return getSavedAt(owner, bookmark.templateId);
}
