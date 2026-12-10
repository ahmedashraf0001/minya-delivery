import { cloudflareTest } from "@cloudflare/vitest-pool-workers";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./wrangler.jsonc" },
      miniflare: {
        bindings: {
          TICKET_SECRET: "test-ticket-secret-32-bytes-minimum",
          METRICS_TOKEN: "test-metrics-token-secret",
        },
      },
    }),
  ],
});
