import { useSession } from '../lib/auth';

/** RLS reads are scoped to the viewer, not just the requested author/post. Token refresh
 * keeps the same scope; sign-in/out changes it. Never fetch as anon during restoration. */
export function useViewerScope() {
  const { session, initializing } = useSession();
  return {
    key: initializing ? 'restoring' : session?.user?.id ?? 'anonymous',
    ready: !initializing,
  };
}
