const SUPABASE_URL = "https://kdegkwwgpadijyxyqxmi.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_LiwuUUADPlmsbk5MxgZY8g_oMNFUEsy";

if (typeof window !== "undefined") {
  if (!window.supabase) {
    throw new Error("Biblioteca Supabase indisponível. Verifique o carregamento do SDK.");
  }
  window.supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
}

