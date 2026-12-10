import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/**
 * Supabase settings from the environment (.env locally, Project Settings →
 * Environment Variables on Vercel). The URL is reduced to its origin, so a
 * value copied with "/rest/v1/" on the end still works.
 */
function env(name: string): string {
  const v = process.env[name]?.trim();
  if (!v) throw new Error(`${name} is not set. Add it to .env (or to the Vercel project's environment variables).`);
  return v;
}

export const config = {
  get url() { return new URL(env("SUPABASE_URL")).origin; },
  get publishableKey() { return env("SUPABASE_PUBLISHABLE_KEY"); },
  get secretKey() { return env("SUPABASE_SECRET_KEY"); },
};

const noSession = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };

let adminClient: SupabaseClient | null = null;
/** Full-access client (secret key). Server only; bypasses row level security. */
export function admin(): SupabaseClient {
  return (adminClient ??= createClient(config.url, config.secretKey, noSession));
}

/** A fresh public client, used to check a password without keeping a session. */
export function publicClient(): SupabaseClient {
  return createClient(config.url, config.publishableKey, noSession);
}
