/**
 * ============================================================
 * Supabase Configuration
 * Primary Project (Stickers, Quotes, Settings): zrzjnmtkgegwhsmmjczm
 * Poster Project (Poster Images): lcpfwhvolgpepqnmksnn
 * ============================================================
 */
window.SUPABASE_URL = 'https://zrzjnmtkgegwhsmmjczm.supabase.co';
window.SUPABASE_ANON_KEY = 'sb_publishable_Jbz8r3jklxzi2nX6LjVreg__Uv4LkMu';

window.POSTER_SUPABASE_URL = 'https://lcpfwhvolgpepqnmksnn.supabase.co';
window.POSTER_SUPABASE_ANON_KEY = 'sb_publishable_IckbXqOEXveFDMgG-i2OPw_as4ppvO3';

// Primary Supabase client (Stickers)
window.getSupabaseClient = function () {
  if (!window.SUPABASE_URL || !window.SUPABASE_ANON_KEY) return null;
  if (!window._supabaseClient) {
    window._supabaseClient = window.supabase.createClient(
      window.SUPABASE_URL,
      window.SUPABASE_ANON_KEY
    );
  }
  return window._supabaseClient;
};

// Second Supabase client (Poster Images)
window.getPosterSupabaseClient = function () {
  if (!window.POSTER_SUPABASE_URL || !window.POSTER_SUPABASE_ANON_KEY) return null;
  if (!window._posterSupabaseClient) {
    window._posterSupabaseClient = window.supabase.createClient(
      window.POSTER_SUPABASE_URL,
      window.POSTER_SUPABASE_ANON_KEY
    );
  }
  return window._posterSupabaseClient;
};
