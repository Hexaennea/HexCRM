import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/**
 * The browser's Supabase client. Its URL and publishable key come from the
 * server (/api/config), so they are set once, in .env or on Vercel, and never
 * built into the bundle. Returns null when the server can't be reached: the
 * CRM then opens in its original preview mode.
 */
let client: SupabaseClient | null = null;

export async function connectSupabase(): Promise<SupabaseClient | null> {
  if (client) return client;
  try {
    // The API may still be starting (npm run dev starts both servers at once, and a
    // Vercel function can be cold), so retry briefly before falling back to preview mode.
    let res: Response | null = null;
    for (let i = 0, wait = 300; i < 8; i++, wait = Math.min(wait * 1.6, 2000)) {
      res = await fetch("/api/config", { cache: "no-store" }).catch(() => null);
      if (res && (res.ok || res.status < 500)) break; // answered (404 = no API here: preview)
      await new Promise(r => setTimeout(r, wait));
    }
    if (!res?.ok) return null;
    const { url, publishableKey } = (await res.json()) as { url: string; publishableKey: string };
    client = createClient(url, publishableKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: "hexigo.auth" },
    });
    return client;
  } catch {
    return null;
  }
}

export function supabase(): SupabaseClient {
  if (!client) throw new Error("Supabase isn't connected yet");
  return client;
}
