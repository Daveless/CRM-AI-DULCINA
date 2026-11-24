// Gestión de plantillas de WhatsApp desde el panel, sin exponer el token.
// Acciones: sync (trae todas desde Meta), create, delete.
import { createTemplate, deleteTemplate, listTemplates } from "../_shared/whatsapp-gateway.ts";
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

function qualityOf(t: any): string | null {
  return t.quality_score?.score ?? null;
}

async function sync() {
  const remote = await listTemplates();
  for (const t of remote) {
    const { error } = await supabase.from("whatsapp_templates").upsert(
      {
        meta_id: t.id,
        name: t.name,
        language: t.language,
        category: t.category,
        status: t.status,
        components: t.components ?? [],
        quality_score: qualityOf(t),
        rejected_reason: t.rejected_reason && t.rejected_reason !== "NONE" ? t.rejected_reason : null,
      },
      { onConflict: "name,language" },
    );
    if (error) throw error;
  }
  // Las que ya no existen en Meta se borran del espejo.
  const remoteIds = remote.map((t) => t.id);
  if (remoteIds.length) {
    await supabase.from("whatsapp_templates").delete().not("meta_id", "in", `(${remoteIds.join(",")})`);
  }
  return { count: remote.length };
}

// payload: { name, language, category, headerText?, bodyText, footerText?, bodyExamples?: string[], buttons?: {type:"QUICK_REPLY"|"URL", text, url?}[] }
async function create(payload: any) {
  const name = String(payload.name ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9_]+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (!name) throw new Error("missing_name");
  if (!payload.bodyText) throw new Error("missing_body");

  const components: any[] = [];
  if (payload.headerText) components.push({ type: "HEADER", format: "TEXT", text: payload.headerText });

  const body: any = { type: "BODY", text: payload.bodyText };
  const varCount = (payload.bodyText.match(/\{\{\d+\}\}/g) ?? []).length;
  if (varCount > 0) {
    const examples: string[] = payload.bodyExamples ?? [];
    if (examples.length < varCount || examples.some((e: string) => !e)) throw new Error("missing_body_examples");
    body.example = { body_text: [examples.slice(0, varCount)] };
  }
  components.push(body);

  if (payload.footerText) components.push({ type: "FOOTER", text: payload.footerText });
  if (payload.buttons?.length) {
    components.push({
      type: "BUTTONS",
      buttons: payload.buttons.map((b: any) =>
        b.type === "URL" ? { type: "URL", text: b.text, url: b.url } : { type: "QUICK_REPLY", text: b.text }
      ),
    });
  }

  const language = payload.language ?? "es";
  const category = payload.category ?? "UTILITY";
  const result = await createTemplate({ name, language, category, components });

  const { error } = await supabase.from("whatsapp_templates").upsert(
    { meta_id: result.id, name, language, category: result.category ?? category, status: result.status, components },
    { onConflict: "name,language" },
  );
  if (error) throw error;
  return { id: result.id, status: result.status, name };
}

async function remove(payload: any) {
  const { data: tpl, error } = await supabase.from("whatsapp_templates").select("*").eq("id", payload.id).single();
  if (error) throw error;
  await deleteTemplate(tpl.name, tpl.meta_id ?? undefined);
  await supabase.from("whatsapp_templates").delete().eq("id", tpl.id);
  return {};
}

Deno.serve(withOperatorAuth(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return reply({ error: "method_not_allowed" }, 405);
  try {
    const { action, payload } = await req.json();
    switch (action) {
      case "sync":
        return reply({ ok: true, ...(await sync()) });
      case "create":
        return reply({ ok: true, ...(await create(payload)) });
      case "delete":
        return reply({ ok: true, ...(await remove(payload)) });
      default:
        return reply({ ok: false, error: `unknown_action:${action}` }, 400);
    }
  } catch (err) {
    return reply({ ok: false, error: String(err) }, 500);
  }
}));
