/**
 * Firemn� token  placeholder pro budouc� validaci proti Supabase / Edge Function.
 * Token se zat�m ukl�d� do user_metadata (company_token) pYi registraci v Sanitize.js.
 */
export function generateCompanyToken(prefix = "AETH") {
  const part = () => Math.random().toString(36).slice(2, 8).toUpperCase();
  return `${prefix}-${part()}-${part()}`
}

export async function validateCompanyToken(token, supabase) {
  if (!token || !supabase) return { valid: false, reason: "missing" };
  // TODO: napojit na tabulku company_tokens / Edge Function
  return { valid: true, reason: "stub" }

}
