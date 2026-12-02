// CORS para las funciones que el panel llama desde el navegador
// (operator-send, order-actions). En local el gateway de Supabase lo resuelve
// solo; en el proyecto en la nube cada función tiene que responder el
// preflight (OPTIONS) y mandar los encabezados ella misma, o el navegador
// bloquea la llamada desde crm.dulcinachocolates.com.
//
// Orígenes permitidos: secreto PANEL_ORIGINS (lista separada por comas) o,
// si no está definido, los valores por defecto de abajo.
const DEFAULT_ORIGINS = ["https://crm.dulcinachocolates.com", "http://localhost:5173"];

function allowedOrigins(): string[] {
  const fromEnv = Deno.env.get("PANEL_ORIGINS");
  if (!fromEnv) return DEFAULT_ORIGINS;
  return fromEnv.split(",").map((o) => o.trim()).filter(Boolean);
}

function corsHeaders(origin: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Vary": "Origin",
  };
  if (origin && allowedOrigins().includes(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
  }
  return headers;
}

// Envuelve el handler de Deno.serve: responde el preflight y agrega los
// encabezados CORS a cualquier respuesta (incluidos los errores 4xx/5xx).
export function withCors(handler: (req: Request) => Promise<Response>) {
  return async (req: Request): Promise<Response> => {
    const cors = corsHeaders(req.headers.get("Origin"));
    if (req.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: cors });
    }
    const res = await handler(req);
    const headers = new Headers(res.headers);
    for (const [key, value] of Object.entries(cors)) headers.set(key, value);
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
  };
}
