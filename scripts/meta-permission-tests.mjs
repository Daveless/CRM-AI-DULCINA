// Hace al menos una llamada exitosa por cada permiso de la app de Meta,
// para completar la sección "Testing" (cada prueba vale 30 días; los
// contadores pueden tardar hasta 24 h en aparecer en el App Dashboard).
//
// Uso:
//   node scripts/meta-permission-tests.mjs                 # solo lecturas (no envía nada)
//   node scripts/meta-permission-tests.mjs --send-to=5939XXXXXXXX
//        # además envía la plantilla hello_world a ese número (whatsapp_business_messaging)
//   node scripts/meta-permission-tests.mjs --event
//        # además envía un evento de PRUEBA al dataset (whatsapp_business_manage_events)
//
// Lee WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID y WABA_ID del .env de la
// raíz (o de las variables de entorno). Acepta META_TEST_TOKEN para probar con
// un token del Graph API Explorer sin tocar el .env. Nunca imprime el token.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const env = { ...process.env };
const envFile = join(root, ".env");
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.+?)\s*$/);
    if (m && !env[m[1]]) env[m[1]] = m[2];
  }
}

const TOKEN = env.META_TEST_TOKEN || env.WHATSAPP_ACCESS_TOKEN;
const WABA = env.WABA_ID;
const PHONE = env.WHATSAPP_PHONE_NUMBER_ID;
const V = "v21.0";
const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, "").split("=")).map(([k, v]) => [k, v ?? true]));

if (!TOKEN || !WABA) {
  console.error("Falta WHATSAPP_ACCESS_TOKEN (o META_TEST_TOKEN) o WABA_ID en el .env.");
  process.exit(1);
}

async function graph(method, path, body) {
  const url = `https://graph.facebook.com/${V}/${path}`;
  const res = await fetch(url, {
    method,
    headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error?.message ?? `HTTP ${res.status}`);
  return json;
}

const results = [];
async function test(permission, label, fn) {
  try {
    const detail = await fn();
    results.push({ permission, ok: true });
    console.log(`OK    ${permission.padEnd(34)} ${label}${detail ? ` → ${detail}` : ""}`);
    return true;
  } catch (err) {
    results.push({ permission, ok: false });
    console.log(`FALLA ${permission.padEnd(34)} ${label} → ${err.message}`);
    return false;
  }
}

// Contexto: quién es el token y qué permisos tiene.
let granted = [];
try {
  const me = await graph("GET", "me?fields=id,name");
  const perms = await graph("GET", "me/permissions");
  granted = (perms.data ?? []).filter((p) => p.status === "granted").map((p) => p.permission);
  console.log(`Token de: ${me.name} (${me.id})`);
  console.log(`Permisos concedidos: ${granted.join(", ") || "(ninguno listado)"}\n`);
} catch (err) {
  console.error(`El token no es válido: ${err.message}`);
  process.exit(1);
}

await test("public_profile", "GET /me", async () => (await graph("GET", "me?fields=id,name")).name);

let businessId = null;
await test("whatsapp_business_management", "GET /{waba} + plantillas + números", async () => {
  const waba = await graph("GET", `${WABA}?fields=id,name,owner_business_info`);
  businessId = waba.owner_business_info?.id ?? null;
  const tpl = await graph("GET", `${WABA}/message_templates?fields=name,status&limit=5`);
  const nums = await graph("GET", `${WABA}/phone_numbers?fields=display_phone_number,quality_rating`);
  return `${waba.name}: ${tpl.data?.length ?? 0} plantillas, ${nums.data?.length ?? 0} números`;
});

await test("business_management", "GET /{business_id}", async () => {
  if (!businessId) {
    const biz = await graph("GET", "me/businesses?fields=id,name");
    businessId = biz.data?.[0]?.id;
  }
  if (!businessId) throw new Error("no se encontró el portafolio comercial");
  const b = await graph("GET", `${businessId}?fields=id,name,verification_status`);
  return `${b.name} (verificación: ${b.verification_status ?? "—"})`;
});

let adAccount = null;
await test("ads_read", "GET /me/adaccounts + insights", async () => {
  const accts = await graph("GET", "me/adaccounts?fields=id,name,account_status&limit=25");
  adAccount = accts.data?.[0]?.id;
  if (!adAccount) throw new Error("el token no tiene acceso a ninguna cuenta publicitaria");
  const ins = await graph("GET", `${adAccount}/insights?fields=spend,impressions&date_preset=last_30d`);
  return `${accts.data.length} cuenta(s); gasto 30d en ${adAccount}: ${ins.data?.[0]?.spend ?? "0"}`;
});

let datasetId = null;
await test("whatsapp_business_manage_events", "GET/POST /{waba}/dataset", async () => {
  const d = await graph("GET", `${WABA}/dataset`);
  datasetId = d.data?.[0]?.dataset_id ?? d.data?.[0]?.id ?? d.id ?? null;
  if (!datasetId) {
    const created = await graph("POST", `${WABA}/dataset`, {});
    datasetId = created.id ?? created.dataset_id;
    return `dataset creado: ${datasetId}`;
  }
  return `dataset: ${datasetId}`;
});

if (args.event && datasetId) {
  await test("whatsapp_business_manage_events", "POST /{dataset}/events (evento de prueba)", async () => {
    const r = await graph("POST", `${datasetId}/events`, {
      data: [
        {
          event_name: "Purchase",
          event_time: Math.floor(Date.now() / 1000),
          action_source: "business_messaging",
          messaging_channel: "whatsapp",
          user_data: { whatsapp_business_account_id: WABA, ...(args.clid ? { ctwa_clid: args.clid } : {}) },
          custom_data: { currency: "USD", value: 1 },
        },
      ],
      test_event_code: env.META_TEST_EVENT_CODE || "TEST_DULCINA",
    });
    return `eventos recibidos: ${r.events_received ?? "?"}`;
  });
}

await test("whatsapp_business_messaging", args["send-to"] ? `enviar hello_world a ${args["send-to"]}` : "GET /{phone_number_id}", async () => {
  if (!PHONE) throw new Error("falta WHATSAPP_PHONE_NUMBER_ID");
  if (args["send-to"]) {
    const r = await graph("POST", `${PHONE}/messages`, {
      messaging_product: "whatsapp",
      to: String(args["send-to"]).replace(/\D/g, ""),
      type: "template",
      template: { name: "hello_world", language: { code: "en_US" } },
    });
    return `wamid ${r.messages?.[0]?.id}`;
  }
  const p = await graph("GET", `${PHONE}?fields=display_phone_number,messaging_limit_tier`);
  return `${p.display_phone_number} (usa --send-to para un envío real)`;
});

const missing = ["whatsapp_business_messaging", "whatsapp_business_management", "whatsapp_business_manage_events", "ads_read", "business_management"]
  .filter((p) => !granted.includes(p));
console.log(`\n${results.filter((r) => r.ok).length}/${results.length} llamadas OK`);
if (missing.length) console.log(`El token NO tiene estos permisos (genera uno nuevo que los incluya): ${missing.join(", ")}`);
