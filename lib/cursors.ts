/** Preserve the wire timestamp, including Postgres microseconds. */
export type TimestampCursor = { createdAt: string; id: string };

export function timestampCursorFilter(after: TimestampCursor, kind: 'post' | 'save' = 'post'): string {
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(after.id)
    || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(after.createdAt)
    || !Number.isFinite(Date.parse(after.createdAt))) throw new Error(`Invalid ${kind} cursor.`);
  return `created_at.lt."${after.createdAt}",and(created_at.eq."${after.createdAt}",id.lt.${after.id})`;
}

