import { cloudflareTest } from "@cloudflare/vitest-pool-workers";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./wrangler.jsonc" },
      miniflare: {
        bindings: {
          APP_ENV: "local",
          CORS_ALLOWED_ORIGINS: "https://dashboard.minya.test,http://127.0.0.1:3000",
          TICKET_SECRET: "test-ticket-secret-32-bytes-minimum",
          METRICS_TOKEN: "test-metrics-token-secret",
          SUPABASE_URL: "https://supabase.test",
          SUPABASE_ANON_KEY: "test-anon-key",
          SUPABASE_SERVICE_ROLE_KEY: "test-service-role-key",
          SUPABASE_JWT_ISSUER: "https://supabase.test/auth/v1",
          SUPABASE_JWT_AUDIENCE: "authenticated",
          SUPABASE_JWKS_URL: "https://supabase.test/auth/v1/.well-known/jwks.json",
          SEND_SMS_HOOK_SECRET: "v1,whsec_dGVzdC1zZW5kLXNtcy1ob29rLXNlY3JldC0zMmI=",
          SMS_PROVIDER: "local",
          SMS_DAILY_GLOBAL_LIMIT: "100",
          WHATSAPP_NUMBER: "201000000099",
          WHATSAPP_VERIFY_TOKEN: "test-verify-token",
          WHATSAPP_APP_SECRET: "test-app-secret",
        },
      },
    }),
  ],
});
