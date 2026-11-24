// Autenticación de las Edge Functions que llama el panel.
//
// Acepta:
//   - la sesión de un operador (JWT de Supabase Auth en Authorization: Bearer)
//   - la service role key (llamadas de pg_cron / scripts de administración)
// Rechaza la llave anon y cualquier otra cosa con 401.
//
// Uso: Deno.serve(withOperatorAuth(async (req, auth) => { ... }))
// El wrapper también responde el preflight CORS y añade los encabezados CORS
// a todas las respuestas.
import { serviceClient } from "./supabase-client.ts";

export const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

export interface AuthContext {
  kind: "operator" | "service";
  userId?: string;
  email?: string;
}

const supabase = serviceClient();

function bearer(req: Request): string | null {
  const h = req.headers.get("authorization") ?? "";
  return h.toLowerCase().startsWith("bearer ") ? h.slice(7).trim() : null;
}

export async function authenticate(req: Request): Promise<AuthContext | null> {
  const token = bearer(req);
  if (!token) return null;

  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (serviceKey && token === serviceKey) return { kind: "service" };

  // getUser valida la firma y que la sesión siga vigente; la llave anon no
  // es un usuario, así que devuelve error.
  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data.user) return null;
  return { kind: "operator", userId: data.user.id, email: data.user.email ?? undefined };
}

function withCors(res: Response): Response {
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(CORS_HEADERS)) headers.set(k, v);
  if (!headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

export function withOperatorAuth(handler: (req: Request, auth: AuthContext) => Promise<Response>) {
  return async (req: Request): Promise<Response> => {
    if (req.method === "OPTIONS") return new Response("ok", { headers: CORS_HEADERS });
    const auth = await authenticate(req);
    if (!auth) {
      return withCors(new Response(JSON.stringify({ ok: false, error: "unauthorized" }), { status: 401 }));
    }
    try {
      return withCors(await handler(req, auth));
    } catch (err) {
      return withCors(new Response(JSON.stringify({ ok: false, error: String(err) }), { status: 500 }));
    }
  };
}
