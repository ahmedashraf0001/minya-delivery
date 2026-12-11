import { z } from 'zod';

const schema = z.object({
  VITE_API_URL: z.url(),
  VITE_SUPABASE_URL: z.url(),
  VITE_SUPABASE_PUBLISHABLE_KEY: z.string().min(1),
});

export interface DashboardConfig {
  readonly apiUrl: string;
  readonly supabaseUrl: string;
  readonly supabaseKey: string;
}

/** Reads the build-time settings; a missing one stops the start instead of failing later. */
export function readConfig(env: Record<string, unknown>): DashboardConfig {
  const v = schema.parse(env);
  return {
    apiUrl: v.VITE_API_URL.replace(/\/+$/, ''),
    supabaseUrl: v.VITE_SUPABASE_URL.replace(/\/+$/, ''),
    supabaseKey: v.VITE_SUPABASE_PUBLISHABLE_KEY,
  };
}
