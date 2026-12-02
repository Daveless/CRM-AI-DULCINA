import { createClient } from "@supabase/supabase-js";

export const supabase = createClient(
  import.meta.env.VITE_SUPABASE_URL as string,
  import.meta.env.VITE_SUPABASE_ANON_KEY as string,
);

export const FUNCTIONS_URL = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1`;

// Encabezados para llamar a las Edge Functions con la sesión del operador.
// Sin sesión (vista previa) se manda la llave anon: las funciones con
// withOperatorAuth la rechazan con 401 y la pantalla muestra qué falta.
export async function functionHeaders(): Promise<Record<string, string>> {
  const anon = import.meta.env.VITE_SUPABASE_ANON_KEY as string;
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token ?? anon;
  return {
    "Content-Type": "application/json",
    apikey: anon,
    Authorization: `Bearer ${token}`,
  };
}
