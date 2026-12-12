export type SaveChange = { userId: string; templateId: string } & (
  { saved: true; savedAt: string } | { saved: false }
);
const listeners = new Set<(change: SaveChange) => void>();

/** Bookmarks target templates: neighbouring completion pages must share confirmed changes.
 * No user content/cache is retained here; each mounted page filters by its account/target. */
export function publishSaveChange(change: SaveChange): void {
  listeners.forEach((listener) => listener(change));
}

export function subscribeSaveChanges(listener: (change: SaveChange) => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
