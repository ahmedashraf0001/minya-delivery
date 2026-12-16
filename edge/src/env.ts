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

  /** The app's WhatsApp number (digits, e.g. 2010...), where people send their phone code. */
  WHATSAPP_NUMBER?: string;
  WHATSAPP_VERIFY_TOKEN?: string;
  WHATSAPP_APP_SECRET?: string;
  /** Optional: with these the webhook answers "number confirmed" (free inside the 24h window). */
  WHATSAPP_TOKEN?: string;
  /** SHA-256 fingerprints of the Android signing certificates, comma separated (App Links). */
  ANDROID_CERT_SHA256?: string;
  WHATSAPP_PHONE_NUMBER_ID?: string;

  /** OpenRouter key for the courier's shop suggestions; without it the keyword picks answer. */
  OPENROUTER_API_KEY?: string;
  /** Defaults to the free router (`openrouter/free`). */
  OPENROUTER_MODEL?: string;

  FCM_PROJECT_ID?: string;
  FCM_CLIENT_EMAIL?: string;
  FCM_PRIVATE_KEY?: string;
}
