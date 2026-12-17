// Sign-in by email and password, or by phone code, through Supabase Auth. The library keeps the session and refreshes it.
import { AuthClient, isAuthApiError, isAuthRetryableFetchError } from '@supabase/auth-js';
import type { DashboardConfig } from '../../shared/config';

export type AuthProblem = 'bad_login' | 'unconfirmed_email' | 'bad_phone' | 'unknown_phone' | 'bad_code' | 'too_many' | 'offline' | 'unexpected';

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
    // The server does not say which of the two was wrong.
    case 'invalid_credentials':
      return 'bad_login';
    case 'email_not_confirmed':
      return 'unconfirmed_email';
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

export interface AuthService {
  signInWithPassword(email: string, password: string): Promise<void>;
  sendCode(phone: string): Promise<void>;
  confirmCode(phone: string, code: string): Promise<void>;
  signOut(): Promise<void>;
  getAccessToken(): Promise<string | null>;
  /** Calls back with the signed-in user's id, or null, now and on every change. */
  onUser(listener: (userId: string | null) => void): () => void;
}

export function createAuthService(config: DashboardConfig): AuthService {
  const client = new AuthClient({
    url: `${config.supabaseUrl}/auth/v1`,
    headers: { apikey: config.supabaseKey },
    storageKey: 'mishwar.session',
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
  });

  return {
    async signInWithPassword(email, password) {
      const { error } = await client.signInWithPassword({ email, password });
      if (error) throw new AuthProblemError(problemOf(error));
    },
    async sendCode(phone) {
      const { error } = await client.signInWithOtp({ phone, options: { shouldCreateUser: false } });
      if (error) throw new AuthProblemError(problemOf(error));
    },
    async confirmCode(phone, code) {
      const { error } = await client.verifyOtp({ phone, token: code, type: 'sms' });
      if (error) throw new AuthProblemError(problemOf(error));
    },
    async signOut() {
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
