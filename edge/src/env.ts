export interface Env {
  CITY_HUB: DurableObjectNamespace;
  SMS_RATE_LIMITER: DurableObjectNamespace;
  COMMAND_RATE_LIMITER: RateLimit;
  TICKET_RATE_LIMITER: RateLimit;
  READ_RATE_LIMITER: RateLimit;
  UPLOAD_RATE_LIMITER: RateLimit;

  APP_ENV?: string;
  CORS_ALLOWED_ORIGINS?: string;
  TICKET_SECRET: string;
  METRICS_TOKEN: string;

  SUPABASE_URL: string;
  SUPABASE_ANON_KEY: string;
  SUPABASE_SERVICE_ROLE_KEY: string;
  SUPABASE_JWT_ISSUER: string;
  SUPABASE_JWT_AUDIENCE?: string;
  SUPABASE_JWKS_URL?: string;
  JWKS_MAX_STALE_SECONDS?: string;

  SEND_SMS_HOOK_SECRET?: string;
  SMS_PROVIDER?: string;
  SMS_DAILY_GLOBAL_LIMIT?: string;

  FCM_PROJECT_ID?: string;
  FCM_CLIENT_EMAIL?: string;
  FCM_PRIVATE_KEY?: string;
}
