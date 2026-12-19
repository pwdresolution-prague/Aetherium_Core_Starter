/**
 * Supabase klient pro Student Login
 * Vyžaduje Vite env: VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY
 */
import { createClient } from "@supabase/supabase-js";

const supabaseUrl = import.meta.env?.VITE_SUPABASE_URL;
const supabaseAnonKey = import.meta.env?.VITE_SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseAnonKey) {
  console.error(
    "[SupabaseConnectEnv] Chybí VITE_SUPABASE_URL nebo VITE_SUPABASE_ANON_KEY. Zkontroluj .env a Vite konfiguraci."
  );
}

export const supabase = createClient(supabaseUrl || "", supabaseAnonKey || "");

/** Volitelný diagnostický test (bez alertu) */
export async function testConnection() {
  try {
    const { data, error } = await supabase.from("profiles").select("id").limit(1);
    if (error) {
      console.error("[Supabase] Chyba připojení:", error.message);
      return false;
    }
    console.log("[Supabase] Připojení OK", data);
    return true;
  } catch (err) {
    console.error("[Supabase] Výjimka při testu:", err);
    return false;
  }
}

// V dev režimu lze odkomentovat:
// if (import.meta.env?.DEV) testConnection();
