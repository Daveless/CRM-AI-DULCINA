// Autenticación de las Edge Functions que llama el panel.
//
// Acepta:
//   - la sesión de un operador (JWT de Supabase Auth en Authorization: Bearer)
//   - la service role key (llamadas de pg_cron / scripts de administración)
// Rechaza la llave anon y cualquier otra cosa con 401.
//
// Uso: Deno.serve(withOperatorAuth(async (req, auth) => { ... }))
// El wrapper también responde el preflight CORS y añade los encabezados CORS
// (solo para los orígenes permitidos en _shared/cors.ts / PANEL_ORIGINS)
// a todas las respuestas, incluidos los 401 y 500.
import { serviceClient } from "./supabase-client.ts";
import { withCors } from "./cors.ts";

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

function json(res: Response): Response {
  if (res.headers.has("Content-Type")) return res;
  const headers = new Headers(res.headers);
  headers.set("Content-Type", "application/json");
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

export function withOperatorAuth(handler: (req: Request, auth: AuthContext) => Promise<Response>) {
  return withCors(async (req: Request): Promise<Response> => {
    const auth = await authenticate(req);
    if (!auth) {
      return json(new Response(JSON.stringify({ ok: false, error: "unauthorized" }), { status: 401 }));
    }
    try {
      return json(await handler(req, auth));
    } catch (err) {
      return json(new Response(JSON.stringify({ ok: false, error: String(err) }), { status: 500 }));
    }
  });
}
