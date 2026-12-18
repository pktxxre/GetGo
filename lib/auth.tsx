import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase } from './supabase';

/**
 * Auth via email OTP (a 6-digit code), chosen for the cold web funnel: a stranger who arrives
 * from a TikTok link and taps `save it` gets asked for an email and a code — no password, no
 * social-SDK setup, no deep-link redirect dance, identical on web and native. Social + Sign
 * in with Apple is the App Store gate and lands with the native build, not the funnel.
 *
 * The supabase client keeps the session and injects the bearer token, so authenticated
 * PostgREST calls Just Work. The client now persists that session across restarts via an
 * AsyncStorage adapter (see lib/supabase.ts). `onAuthStateChange` emits INITIAL_SESSION after
 * restoration, then sign-in, token refresh and sign-out. It is the single session source:
 * a separate startup getSession() could finish late and overwrite a newer auth event.
 */

type AuthContextValue = {
  session: Session | null;
  /** true until the first authoritative auth event — avoids a signed-out flash. */
  initializing: boolean;
  /** send a login code to this email (creates the user if new). */
  sendCode: (email: string) => Promise<void>;
  /** Return the verified identity for follow-up work; session state still comes from events. */
  verifyCode: (email: string, token: string) => Promise<string>;
  signOut: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [initializing, setInitializing] = useState(true);

  useEffect(() => {
    let live = true;
    let transitioned = false;
    const { data: sub } = supabase.auth.onAuthStateChange((event, next) => {
      // The SDK's initial snapshot is asynchronous. A live transition wins if it arrives
      // first; an already-queued callback from an unsubscribed effect must also be inert.
      if (!live || (event === 'INITIAL_SESSION' && transitioned)) return;
      if (event !== 'INITIAL_SESSION') transitioned = true;
      setSession(next);
      setInitializing(false);
    });
    return () => { live = false; sub.subscription.unsubscribe(); };
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      session,
      initializing,
      sendCode: async (email) => {
        const { error } = await supabase.auth.signInWithOtp({
          email: email.trim(),
          options: { shouldCreateUser: true },
        });
        if (error) throw error;
      },
      verifyCode: async (email, token) => {
        const { data, error } = await supabase.auth.verifyOtp({ email: email.trim(), token: token.trim(), type: 'email' });
        if (error) throw error;
        const uid = data.session?.user.id;
        if (!uid || data.user?.id !== uid) throw new Error('verification did not establish a session');
        return uid;
      },
      signOut: async () => {
        const { error } = await supabase.auth.signOut();
        if (error) throw error;
      },
    }),
    [session, initializing],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useSession(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useSession must be used within <SessionProvider>');
  return ctx;
}
