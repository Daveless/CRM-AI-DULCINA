// Envía a Meta un evento de conversión que el operador completó a mano
// (Conversions API para Business Messaging). Acciones:
//   send    { eventId, value, currency, customData?, operator? }
//   discard { eventId }
import { graphFetch } from "../_shared/whatsapp-gateway.ts";
import { getDatasetId, getWabaId } from "../_shared/meta-config.ts";
import { serviceClient } from "../_shared/supabase-client.ts";
import { withOperatorAuth } from "../_shared/auth.ts";

const supabase = serviceClient();

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

function reply(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
}

async function send(payload: any) {
  const { data: ev, error } = await supabase.from("meta_events").select("*").eq("id", payload.eventId).single();
  if (error) throw error;
  if (ev.status === "enviado") throw new Error("event_already_sent");

  const value = Number(payload.value);
  const currency = String(payload.currency ?? "").trim().toUpperCase();
  if (!Number.isFinite(value) || value < 0) throw new Error("invalid_value");
  if (!/^[A-Z]{3}$/.test(currency)) throw new Error("invalid_currency");
  const customData = { ...(payload.customData ?? {}), value, currency };

  const wabaId = getWabaId();
  const testCode = Deno.env.get("META_TEST_EVENT_CODE");

  const body: Record<string, unknown> = {
    data: [
      {
        event_name: ev.event_name,
        event_time: Math.floor(Date.now() / 1000),
        event_id: ev.id, // deduplicación del lado de Meta
        action_source: "business_messaging",
        messaging_channel: "whatsapp",
        user_data: {
          whatsapp_business_account_id: wabaId,
          ...(ev.ctwa_clid ? { ctwa_clid: ev.ctwa_clid } : {}),
        },
        custom_data: customData,
      },
    ],
  };
  if (testCode) body.test_event_code = testCode;

  try {
    const datasetId = await getDatasetId({ create: true });
    if (!datasetId) throw new Error("dataset_not_available");
    const response = await graphFetch(`${datasetId}/events`, { method: "POST", body: JSON.stringify(body) });
    await supabase
      .from("meta_events")
      .update({
        status: "enviado",
        value,
        currency,
        custom_data: customData,
        response,
        error: null,
        sent_at: new Date().toISOString(),
        sent_by: payload.operator ?? "operador",
      })
      .eq("id", ev.id);
    return { response };
  } catch (err) {
    await supabase
      .from("meta_events")
      .update({ status: "error", value, currency, custom_data: customData, error: String(err) })
      .eq("id", ev.id);
    throw err;
  }
}

Deno.serve(withOperatorAuth(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return reply({ error: "method_not_allowed" }, 405);
  try {
    const { action, payload } = await req.json();
    if (action === "send") return reply({ ok: true, ...(await send(payload)) });
    if (action === "discard") {
      const { error } = await supabase.from("meta_events").update({ status: "descartado" }).eq("id", payload.eventId);
      if (error) throw error;
      return reply({ ok: true });
    }
    return reply({ ok: false, error: `unknown_action:${action}` }, 400);
  } catch (err) {
    return reply({ ok: false, error: String(err) }, 500);
  }
}));
