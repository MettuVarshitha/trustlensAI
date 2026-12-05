import { createClient, type SupabaseClient } from '@supabase/supabase-js';

/**
 * Frontend Supabase client configuration (Vite).
 *
 * SECURITY RULE:
 * Only public/anon variables prefixed with VITE_ are accessible in the browser:
 *   - VITE_SUPABASE_URL
 *   - VITE_SUPABASE_ANON_KEY
 *
 * NEVER expose SUPABASE_SERVICE_ROLE_KEY or any secret key in frontend code.
 * All privileged operations remain strictly on the Express backend.
 */

const PLACEHOLDER_PATTERN = /^(your[-_]|replace[-_]|changeme|example)|your-project-ref/i;

function readPublicSupabaseConfig(): { url: string; anonKey: string } | null {
  const url = (import.meta.env.VITE_SUPABASE_URL || '').trim();
  const anonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY || '').trim();

  if (!url || !anonKey) {
    return null;
  }
  if (PLACEHOLDER_PATTERN.test(url) || PLACEHOLDER_PATTERN.test(anonKey)) {
    return null;
  }

  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
  } catch {
    return null;
  }

  return { url, anonKey };
}

let browserClient: SupabaseClient | null = null;

export function isBrowserSupabaseConfigured(): boolean {
  return readPublicSupabaseConfig() !== null;
}

/**
 * Returns a reusable browser Supabase client when VITE_SUPABASE_URL and
 * VITE_SUPABASE_ANON_KEY are configured, or null if not yet set.
 * Existing SQLite/JWT authentication remains active until Supabase Auth is tested and enabled.
 */
export function getBrowserSupabaseClient(): SupabaseClient | null {
  const cfg = readPublicSupabaseConfig();
  if (!cfg) {
    return null;
  }
  if (!browserClient) {
    browserClient = createClient(cfg.url, cfg.anonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    });
  }
  return browserClient;
}
