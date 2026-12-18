import { useEffect, useRef } from 'react';
import { useSession } from '../lib/auth';
import { trackVisit, identify } from '../lib/analytics';

/**
 * Fires the funnel's two events (T19). Mounted once in the shell, inside <SessionProvider> so it
 * can see sign-in happen.
 *
 * Both calls are deduped twice over — a ref here, and the server's (visitor, kind, user, day)
 * uniqueness key — because React re-renders and StrictMode double-invokes are not the kind of
 * thing a kill/continue metric should be sensitive to.
 */
export function useAnalytics(): void {
  const { session, initializing } = useSession();
  const userId = session?.user?.id ?? null;

  const visitSent = useRef(false);
  const identifiedAs = useRef<string | null>(null);

  // The arrival. Held until the session has resolved so a signed-in returning user's visit and
  // identify land together rather than a frame apart.
  useEffect(() => {
    if (initializing || visitSent.current) return;
    visitSent.current = true;
    void trackVisit();
  }, [initializing]);

  // The conversion join: this visitor is now this account. Re-fires if the account changes
  // (sign out → sign in as someone else), which is a genuinely different link.
  useEffect(() => {
    if (!userId || identifiedAs.current === userId) return;
    identifiedAs.current = userId;
    void identify(userId);
  }, [userId]);
}
