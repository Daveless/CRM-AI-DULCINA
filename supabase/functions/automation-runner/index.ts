// Procesa las corridas de automatizaciones vencidas (automation_runs).
// En producción lo llama pg_cron cada minuto; en local, el botón "Procesar
// ahora" del panel. Body opcional: { action: "bulk", automationId } para
// encolar un envío masivo y procesarlo de inmediato.
import { sendTemplate } from "../_shared/whatsapp-gateway.ts";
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

const money = (n: unknown) => Number(n ?? 0).toFixed(2);

async function resolveVariables(variableMap: string[], conversation: any, customer: any): Promise<string[]> {
  const needsOrder = variableMap.some((v) => ["codigo_pedido", "total", "abono", "saldo", "fecha_entrega"].includes(v));
  let order: any = null;
  if (needsOrder) {
    const { data } = await supabase
      .from("orders")
      .select("order_code, total, deposit_required, amount_verified, delivery_date")
      .eq("conversation_id", conversation.id)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    order = data;
  }

  return variableMap.map((key) => {
    if (key.startsWith("texto:")) return key.slice("texto:".length);
    switch (key) {
      case "nombre":
        return customer?.full_name?.split(" ")[0] || "cliente";
      case "telefono":
        return conversation.wa_id;
      case "codigo_pedido":
        return order?.order_code ?? "-";
      case "total":
        return money(order?.total);
      case "abono":
        return money(order?.deposit_required);
      case "saldo":
        return money((order?.total ?? 0) - (order?.amount_verified ?? 0));
      case "fecha_entrega":
        return order?.delivery_date ?? "-";
      default:
        return "-";
    }
  });
}

function renderBody(components: any[], header: string[], body: string[]): string {
  const fill = (text: string, values: string[]) => text.replace(/\{\{(\d+)\}\}/g, (_, n) => values[Number(n) - 1] ?? "");
  const parts: string[] = [];
  for (const c of components ?? []) {
    if (c.type === "HEADER" && c.text) parts.push(`*${fill(c.text, header)}*`);
    if (c.type === "BODY") parts.push(fill(c.text, body));
    if (c.type === "FOOTER") parts.push(`_${c.text}_`);
  }
  return parts.join("\n");
}

async function finish(runId: string, patch: Record<string, unknown>) {
  await supabase
    .from("automation_runs")
    .update({ ...patch, processed_at: new Date().toISOString() })
    .eq("id", runId);
}

async function processRun(run: any): Promise<string> {
  const { data: automation } = await supabase
    .from("automations")
    .select("*, template:whatsapp_templates(*)")
    .eq("id", run.automation_id)
    .single();
  const { data: conversation } = await supabase.from("conversations").select("*").eq("id", run.conversation_id).single();
  const { data: customer } = conversation?.customer_id
    ? await supabase.from("customers").select("*").eq("id", conversation.customer_id).single()
    : { data: null };

  const skip = async (reason: string) => {
    await finish(run.id, { status: "omitido", skip_reason: reason });
    return "omitido";
  };

  if (!automation || !conversation) return await skip("datos_no_encontrados");
  if (!automation.enabled) return await skip("automatizacion_desactivada");
  const template = automation.template;
  if (!template || template.status !== "APPROVED") return await skip("plantilla_no_aprobada");
  if (automation.only_if_still_in_stage && conversation.funnel_stage !== automation.trigger_stage) {
    return await skip("ya_no_esta_en_la_etapa");
  }
  if (template.category === "MARKETING" && customer?.marketing_opt_out) return await skip("opt_out_marketing");
  if (customer?.deleted_at) return await skip("cliente_eliminado");

  const headerHasVar = (template.components ?? []).some((c: any) => c.type === "HEADER" && /\{\{1\}\}/.test(c.text ?? ""));
  const values = await resolveVariables(automation.variable_map ?? [], conversation, customer);
  // Si el encabezado lleva {{1}}, se usa el primer valor para él y el resto para el cuerpo.
  const header = headerHasVar ? values.slice(0, 1) : [];
  const body = headerHasVar ? values.slice(1) : values;

  try {
    const { waMessageId } = await sendTemplate(conversation.wa_id, template.name, template.language, { header, body });
    const { data: msg } = await supabase
      .from("messages")
      .insert({
        conversation_id: conversation.id,
        wa_message_id: waMessageId ?? null,
        direction: "out",
        sender_type: "sistema",
        msg_type: "template",
        template_name: template.name,
        body: renderBody(template.components, header, body),
      })
      .select("id")
      .single();
    await supabase.from("conversations").update({ last_outbound_at: new Date().toISOString() }).eq("id", conversation.id);
    await finish(run.id, { status: "enviado", message_id: msg?.id ?? null });
    return "enviado";
  } catch (err) {
    await finish(run.id, { status: "error", error: String(err) });
    return "error";
  }
}

async function processDue() {
  const summary: Record<string, number> = { enviado: 0, omitido: 0, error: 0 };
  // Lotes hasta vaciar la cola (con tope para no exceder el tiempo de la función).
  for (let i = 0; i < 10; i++) {
    const { data: runs, error } = await supabase.rpc("claim_due_automation_runs", { p_limit: 50 });
    if (error) throw error;
    if (!runs?.length) break;
    for (const run of runs) {
      const result = await processRun(run);
      summary[result] = (summary[result] ?? 0) + 1;
    }
  }
  return summary;
}

Deno.serve(withOperatorAuth(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return reply({ error: "method_not_allowed" }, 405);
  try {
    const body = await req.json().catch(() => ({}));
    let queued = 0;
    if (body.action === "bulk") {
      if (!body.automationId) return reply({ ok: false, error: "missing_automation_id" }, 400);
      const { data, error } = await supabase.rpc("enqueue_bulk_automation", { p_automation_id: body.automationId });
      if (error) throw error;
      queued = data ?? 0;
    }
    const summary = await processDue();
    return reply({ ok: true, queued, ...summary });
  } catch (err) {
    return reply({ ok: false, error: String(err) }, 500);
  }
}));
