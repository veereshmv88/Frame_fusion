/**
 * ============================================================
 * Supabase Configuration
 * Connected to project: veereshmv88's Project (zrzjnmtkgegwhsmmjczm)
 * Uses the public publishable key (never put service_role here).
 * ============================================================
 */
window.SUPABASE_URL = 'https://zrzjnmtkgegwhsmmjczm.supabase.co';
window.SUPABASE_ANON_KEY = 'sb_publishable_Jbz8r3jklxzi2nX6LjVreg__Uv4LkMu';

// Helper to initialize the Supabase client once
window.getSupabaseClient = function () {
  if (
    !window.SUPABASE_URL ||
    window.SUPABASE_URL.includes('YOUR_PROJECT_ID') ||
    !window.SUPABASE_ANON_KEY ||
    window.SUPABASE_ANON_KEY.includes('YOUR_SUPABASE_ANON_KEY')
  ) {
    return null;
  }
  if (!window._supabaseClient) {
    window._supabaseClient = window.supabase.createClient(
      window.SUPABASE_URL,
      window.SUPABASE_ANON_KEY
    );
  }
  return window._supabaseClient;
};
