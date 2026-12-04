import { useEffect, useState } from 'react';
import { FunctionsFetchError, FunctionsRelayError, Session, User } from '@supabase/supabase-js';
import { supabase } from '../lib/supabaseClient';
import type { AccountRole } from '../lib/permissions';

async function authenticate(body: Record<string, unknown>) {
  const { data: response, error } = await supabase.functions.invoke('hfm-auth', { body });
  if (error || response?.error) {
    const context = error?.context instanceof Response ? error.context : null;
    const detail = context ? await context.clone().json().catch(() => null) : null;
    // Missing functions fail browser preflight and surface as FunctionsFetchError.
    // Keep service outages separate from a genuine credentials rejection.
    const unavailable = error instanceof FunctionsFetchError || error instanceof FunctionsRelayError
      || context?.status === 404 || (context !== null && context.status >= 500);
    const message = unavailable
      ? 'The authentication service is unavailable. Please try again later or contact support.'
      : detail?.error || response?.error || error?.message || 'Authentication failed';
    return { data: { user: null, session: null }, error: new Error(message), role: undefined as AccountRole | undefined };
  }
  const data = response.data as { user: User | null; session: Session | null };
  if (data?.session) {
    const stored = await supabase.auth.setSession({ access_token: data.session.access_token, refresh_token: data.session.refresh_token });
    if (stored.error) return { data, error: stored.error, role: undefined as AccountRole | undefined };
  }
  return { data, error: null, role: response.role as AccountRole | undefined };
}

export const useAuth = () => {
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session: initialSession } }) => {
      setSession(initialSession);
      setUser(initialSession?.user ?? null);
      setLoading(false);
    });

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
      setUser(nextSession?.user ?? null);
      setLoading(false);
    });

    return () => subscription.unsubscribe();
  }, []);

  const signUp = async (
    email: string,
    password: string,
    referralCode?: string,
    firstName?: string,
    lastName?: string,
    country?: string,
    phoneNumber?: string,
    _companyKey?: string,
    registrationCode?: string,
  ) => {
    try {
      const { data, error } = await authenticate({ action: 'sign_up', email, password,
        referral_code: referralCode, first_name: firstName, last_name: lastName,
        country, phone_number: phoneNumber, case_number: registrationCode?.trim(),
      });

      if (data.user && data.session && !error) {
        const { data: onboardingData, error: onboardingError } = await supabase.rpc('ensure_my_client_onboarding');
        const onboarding = onboardingData as { success?: boolean; error?: string } | null;
        if (onboardingError || onboarding?.success !== true) {
          return {
            data,
            error: new Error(onboardingError?.message || onboarding?.error || 'Client account setup did not complete'),
          };
        }
      }

      return { data, error };
    } catch (error) {
      console.error('Error during sign up:', error);
      return {
        data: { user: null, session: null },
        error: new Error('An error occurred during sign up'),
      };
    }
  };

  const signIn = (email: string, password: string, caseNumber = '', loginKind: 'client' | 'staff' = 'client') =>
    authenticate({ action: 'sign_in', email, password, case_number: caseNumber.trim(), login_kind: loginKind });

  const signOut = async () => {
    const { error } = await supabase.auth.signOut();
    if (error) {
      // A password change can invalidate the remote refresh token before the UI
      // has cleared it. Local sign-out still removes that stale browser session.
      await supabase.auth.signOut({ scope: 'local' });
    }
  };

  const updatePassword = (newPassword: string) =>
    supabase.auth.updateUser({ password: newPassword });

  const resetPasswordForEmail = async (email: string) => {
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: `${window.location.origin}/reset-password`,
      });
      if (error) throw error;
      return { error: null };
    } catch (error: unknown) {
      console.error('Error sending password reset email:', error);
      return { error: error instanceof Error ? error : new Error('Could not send the password reset email') };
    }
  };

  return {
    user,
    session,
    loading,
    signUp,
    signIn,
    signOut,
    updatePassword,
    resetPasswordForEmail,
  };
};
