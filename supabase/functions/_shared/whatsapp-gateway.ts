// WhatsAppGateway: única implementación directa contra la Cloud API de Meta.
// El resto del sistema nunca llama a Graph API directamente, solo a estas funciones
// (sección 7.1 y 8.7 de la especificación).

const GRAPH_VERSION = "v21.0";

function env(name: string): string {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`missing_env:${name}`);
  return value;
}

function graphUrl(path: string): string {
  return `https://graph.facebook.com/${GRAPH_VERSION}/${path}`;
}

// Variante que también devuelve los encabezados (los límites de uso de la
// Marketing API vienen en X-Business-Use-Case-Usage / X-App-Usage).
export async function graphFetchWithHeaders(path: string, init: RequestInit): Promise<{ json: any; headers: Headers }> {
  const token = env("WHATSAPP_ACCESS_TOKEN");
  const res = await fetch(graphUrl(path), {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...(init.headers ?? {}),
    },
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(`graph_api_error:${res.status}:${JSON.stringify(json)}`);
  }
  return { json, headers: res.headers };
}

export async function graphFetch(path: string, init: RequestInit): Promise<any> {
  return (await graphFetchWithHeaders(path, init)).json;
}

export function requiredEnv(name: string): string {
  return env(name);
}

export async function sendText(toWaId: string, body: string): Promise<{ waMessageId: string }> {
  const phoneNumberId = env("WHATSAPP_PHONE_NUMBER_ID");
  const json = await graphFetch(`${phoneNumberId}/messages`, {
    method: "POST",
    body: JSON.stringify({
      messaging_product: "whatsapp",
      to: toWaId,
      type: "text",
      text: { body },
    }),
  });
  return { waMessageId: json.messages?.[0]?.id };
}

// Parámetros de texto por componente de la plantilla. `body` llena {{1}},
// {{2}}... del cuerpo; `header` el {{1}} de un encabezado de texto.
export interface TemplateParams {
  header?: string[];
  body?: string[];
}

export async function sendTemplate(
  toWaId: string,
  templateName: string,
  languageCode: string,
  params: TemplateParams | string[] = {},
): Promise<{ waMessageId: string }> {
  const phoneNumberId = env("WHATSAPP_PHONE_NUMBER_ID");
  const p: TemplateParams = Array.isArray(params) ? { body: params } : params;
  const toParams = (values: string[]) => values.map((text) => ({ type: "text", text }));
  const components: unknown[] = [];
  if (p.header?.length) components.push({ type: "header", parameters: toParams(p.header) });
  if (p.body?.length) components.push({ type: "body", parameters: toParams(p.body) });

  const json = await graphFetch(`${phoneNumberId}/messages`, {
    method: "POST",
    body: JSON.stringify({
      messaging_product: "whatsapp",
      to: toWaId,
      type: "template",
      template: { name: templateName, language: { code: languageCode }, components },
    }),
  });
  return { waMessageId: json.messages?.[0]?.id };
}

// ---- Gestión de plantillas (whatsapp_business_management) ----

export async function listTemplates(): Promise<any[]> {
  const wabaId = env("WABA_ID");
  const all: any[] = [];
  let path: string | null =
    `${wabaId}/message_templates?fields=id,name,language,category,status,components,quality_score,rejected_reason&limit=100`;
  while (path) {
    const json = await graphFetch(path, { method: "GET" });
    all.push(...(json.data ?? []));
    const next: string | undefined = json.paging?.next;
    path = next ? next.replace(/^https:\/\/graph\.facebook\.com\/v[\d.]+\//, "") : null;
  }
  return all;
}

export async function createTemplate(template: {
  name: string;
  language: string;
  category: string;
  components: unknown[];
}): Promise<{ id: string; status: string; category: string }> {
  const wabaId = env("WABA_ID");
  return await graphFetch(`${wabaId}/message_templates`, { method: "POST", body: JSON.stringify(template) });
}

export async function deleteTemplate(name: string, metaId?: string): Promise<void> {
  const wabaId = env("WABA_ID");
  const qs = new URLSearchParams({ name });
  if (metaId) qs.set("hsm_id", metaId);
  await graphFetch(`${wabaId}/message_templates?${qs}`, { method: "DELETE" });
}

// ---- Límites de uso del número ----

export async function getPhoneNumberInfo(): Promise<any> {
  const phoneNumberId = env("WHATSAPP_PHONE_NUMBER_ID");
  return await graphFetch(
    `${phoneNumberId}?fields=display_phone_number,verified_name,quality_rating,messaging_limit_tier,throughput,name_status`,
    { method: "GET" },
  );
}

// La URL del medio expira a los 5 minutos y debe descargarse de inmediato (sección 7.2).
export async function downloadMedia(mediaId: string): Promise<{ bytes: Uint8Array; mimeType: string }> {
  const meta = await graphFetch(mediaId, { method: "GET" });
  const token = env("WHATSAPP_ACCESS_TOKEN");
  const res = await fetch(meta.url, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(`media_download_error:${res.status}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  return { bytes, mimeType: meta.mime_type };
}

// Verificación GET del webhook (handshake de suscripción de Meta)
export function verifyWebhookChallenge(params: URLSearchParams): string | null {
  const verifyToken = env("WHATSAPP_VERIFY_TOKEN");
  const mode = params.get("hub.mode");
  const token = params.get("hub.verify_token");
  const challenge = params.get("hub.challenge");
  if (mode === "subscribe" && token === verifyToken) {
    return challenge;
  }
  return null;
}

// Verificación de firma HMAC-SHA256 sobre el cuerpo crudo (X-Hub-Signature-256)
export async function verifySignature(rawBody: string, signatureHeader: string | null): Promise<boolean> {
  if (!signatureHeader?.startsWith("sha256=")) return false;
  const appSecret = env("META_APP_SECRET");
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(appSecret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signatureBytes = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(rawBody));
  const expectedHex = Array.from(new Uint8Array(signatureBytes))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  const providedHex = signatureHeader.slice("sha256=".length);
  return timingSafeEqual(expectedHex, providedHex);
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export interface InboundMessage {
  waMessageId: string;
  fromWaId: string;
  type: string;
  text?: string;
  mediaId?: string;
  mimeType?: string;
  latitude?: number;
  longitude?: number;
  timestamp: string;
  referral?: AdReferral;
  raw: unknown;
}

// Objeto `referral` que Meta adjunta cuando el cliente escribe desde un
// anuncio Click-to-WhatsApp (o una publicación). Solo viene en el mensaje
// que abre la conversación desde el anuncio.
export interface AdReferral {
  sourceType?: string;
  sourceId?: string;
  sourceUrl?: string;
  headline?: string;
  body?: string;
  mediaType?: string;
  ctwaClid?: string;
  raw: unknown;
}

function parseReferral(r: any): AdReferral | undefined {
  if (!r) return undefined;
  return {
    sourceType: r.source_type,
    sourceId: r.source_id,
    sourceUrl: r.source_url,
    headline: r.headline,
    body: r.body,
    mediaType: r.media_type,
    ctwaClid: r.ctwa_clid,
    raw: r,
  };
}

export interface InboundStatus {
  waMessageId: string;
  status: string;
  timestamp: string;
}

// Cambios de estado/calidad de plantillas (campos de webhook
// message_template_status_update y message_template_quality_update).
export interface TemplateUpdate {
  metaId: string;
  name?: string;
  language?: string;
  status?: string;
  reason?: string;
  qualityScore?: string;
}

export interface ParsedWebhook {
  messages: InboundMessage[];
  statuses: InboundStatus[];
  templateUpdates: TemplateUpdate[];
}

// Un payload de Meta puede traer varios entries/changes; se aplanan aquí.
export function parseWebhook(payload: any): ParsedWebhook {
  const messages: InboundMessage[] = [];
  const statuses: InboundStatus[] = [];
  const templateUpdates: TemplateUpdate[] = [];

  for (const entry of payload.entry ?? []) {
    for (const change of entry.changes ?? []) {
      const value = change.value ?? {};

      if (change.field === "message_template_status_update") {
        templateUpdates.push({
          metaId: String(value.message_template_id),
          name: value.message_template_name,
          language: value.message_template_language,
          status: value.event,
          reason: value.reason && value.reason !== "NONE" ? value.reason : undefined,
        });
        continue;
      }
      if (change.field === "message_template_quality_update") {
        templateUpdates.push({ metaId: String(value.message_template_id), qualityScore: value.new_quality_score });
        continue;
      }

      for (const m of value.messages ?? []) {
        const base = {
          waMessageId: m.id,
          fromWaId: m.from,
          type: m.type,
          timestamp: m.timestamp,
          referral: parseReferral(m.referral),
          raw: m,
        };
        if (m.type === "text") {
          messages.push({ ...base, text: m.text?.body });
        } else if (m.type === "image" || m.type === "document" || m.type === "audio" || m.type === "sticker") {
          const media = m[m.type];
          messages.push({ ...base, mediaId: media?.id, mimeType: media?.mime_type });
        } else if (m.type === "location") {
          messages.push({ ...base, latitude: m.location?.latitude, longitude: m.location?.longitude });
        } else {
          messages.push(base);
        }
      }

      for (const s of value.statuses ?? []) {
        statuses.push({ waMessageId: s.id, status: s.status, timestamp: s.timestamp });
      }
    }
  }

  return { messages, statuses, templateUpdates };
}
