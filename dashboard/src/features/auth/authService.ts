// Sign-in by Google or phone code through Supabase Auth. The library keeps the session and refreshes it.
import { AuthClient, isAuthApiError, isAuthRetryableFetchError } from '@supabase/auth-js';
import type { DashboardConfig } from '../../shared/config';

export type AuthProblem = 'bad_phone' | 'unknown_phone' | 'bad_code' | 'too_many' | 'offline' | 'google_failed' | 'unexpected';

export class AuthProblemError extends Error {
  constructor(readonly problem: AuthProblem) {
    super(problem);
    this.name = 'AuthProblemError';
  }
}

/** Egyptian mobile in any usual writing to +20..., or null. */
export function normalizeEgyptianMobile(raw: string): string | null {
  const digits = raw
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[^\d]/g, '')
    .replace(/^00/, '')
    .replace(/^20(?=1)/, '')
    .replace(/^0/, '');
  return /^1\d{9}$/.test(digits) ? `+20${digits}` : null;
}

export function problemOf(error: unknown): AuthProblem {
  if (isAuthRetryableFetchError(error)) return 'offline';
  if (!isAuthApiError(error)) return 'unexpected';
  if (error.status === 429 || error.code?.startsWith('over_')) return 'too_many';
  switch (error.code) {
    // The server answers the same for a wrong and for an expired code.
    case 'otp_expired':
      return 'bad_code';
    case 'otp_disabled':
    case 'signup_disabled':
    case 'user_not_found':
      return 'unknown_phone';
    case 'validation_failed':
      return 'bad_phone';
    default:
      return 'unexpected';
  }
}

/** What Google's answer in the address says. Backing out of Google's page is not a problem. */
export function googleAnswerOf(href: string): 'none' | 'cancelled' | 'answered' {
  const url = new URL(href);
  const hash = new URLSearchParams(url.hash.replace(/^#/, ''));
  const read = (name: string) => url.searchParams.get(name) ?? hash.get(name);
  const error = read('error');
  // Supabase uses the same word when it refuses an account itself, but then adds its own code.
  if (error === 'access_denied' && read('error_code') === null) return 'cancelled';
  return error !== null || url.searchParams.has('code') ? 'answered' : 'none';
}

export interface AuthService {
  /** Leaves for Google's page, which comes back to this address. */
  signInWithGoogle(): Promise<void>;
  /** Why the last trip to Google did not sign in, or null. */
  googleProblem(): Promise<AuthProblem | null>;
  sendCode(phone: string): Promise<void>;
  confirmCode(phone: string, code: string): Promise<void>;
  signOut(): Promise<void>;
  getAccessToken(): Promise<string | null>;
  /** Calls back with the signed-in user's id, or null, now and on every change. */
  onUser(listener: (userId: string | null) => void): () => void;
}

export function createAuthService(config: DashboardConfig): AuthService {
  // Read before the client starts: it takes the code out of the address.
  const googleAnswer = googleAnswerOf(window.location.href);
  const client = new AuthClient({
    url: `${config.supabaseUrl}/auth/v1`,
    headers: { apikey: config.supabaseKey },
    storageKey: 'mishwar.session',
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: true,
    flowType: 'pkce',
  });

  const finishGoogle = async (): Promise<AuthProblem | null> => {
    const { error } = await client.initialize();
    if (googleAnswer === 'none') return null;
    window.history.replaceState(null, '', window.location.pathname);
    if (googleAnswer === 'cancelled') return null;
    if (error) return isAuthRetryableFetchError(error) ? 'offline' : 'google_failed';
    // A code this browser did not ask for is ignored without an error.
    const { data } = await client.getSession();
    return data.session ? null : 'google_failed';
  };
  let googleFinished = finishGoogle();

  return {
    async signInWithGoogle() {
      const { error } = await client.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: `${window.location.origin}${window.location.pathname}`,
          queryParams: { prompt: 'select_account' },
        },
      });
      if (error) throw new AuthProblemError(isAuthRetryableFetchError(error) ? 'offline' : 'google_failed');
    },
    googleProblem: () => googleFinished,
    async sendCode(phone) {
      const { error } = await client.signInWithOtp({ phone, options: { shouldCreateUser: false } });
      if (error) throw new AuthProblemError(problemOf(error));
    },
    async confirmCode(phone, code) {
      const { error } = await client.verifyOtp({ phone, token: code, type: 'sms' });
      if (error) throw new AuthProblemError(problemOf(error));
    },
    async signOut() {
      googleFinished = Promise.resolve(null); // an old failure must not greet the next sign-in
      await client.signOut({ scope: 'local' });
    },
    async getAccessToken() {
      const { data } = await client.getSession();
      return data.session?.access_token ?? null;
    },
    onUser(listener) {
      const { data } = client.onAuthStateChange((_event, session) => listener(session?.user.id ?? null));
      return () => data.subscription.unsubscribe();
    },
  };
}
