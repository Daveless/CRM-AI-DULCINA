// Descubre por API los IDs de Meta que antes había que copiar a mano.
// Solo WHATSAPP_ACCESS_TOKEN y WABA_ID son obligatorios; el resto se
// resuelve con el propio token y se cachea en app_settings:
//   - dataset de eventos  -> GET/POST /{WABA_ID}/dataset
//   - cuentas de anuncios -> GET /me/adaccounts (todas las activas)
// META_DATASET_ID / META_AD_ACCOUNT_ID en el entorno siguen teniendo
// prioridad, por si se quiere fijar uno en particular.
import { graphFetch, requiredEnv } from "./whatsapp-gateway.ts";
import { serviceClient } from "./supabase-client.ts";

const supabase = serviceClient();

async function cached(key: string): Promise<any> {
  const { data } = await supabase.from("app_settings").select("value").eq("key", key).maybeSingle();
  return data?.value ?? null;
}

async function cache(key: string, value: unknown, description: string) {
  await supabase.from("app_settings").upsert({ key, value, description, updated_at: new Date().toISOString() });
}

export function getWabaId(): string {
  return requiredEnv("WABA_ID");
}

function extractDatasetId(json: any): string | null {
  return json?.data?.[0]?.dataset_id ?? json?.data?.[0]?.id ?? json?.dataset_id ?? json?.id ?? null;
}

// create=true crea el dataset si el WABA aún no tiene uno (solo al enviar un evento).
export async function getDatasetId({ create = false } = {}): Promise<string | null> {
  const fromEnv = Deno.env.get("META_DATASET_ID");
  if (fromEnv) return fromEnv;
  const fromCache = await cached("meta_dataset_id");
  if (fromCache) return String(fromCache);

  const waba = getWabaId();
  let id = extractDatasetId(await graphFetch(`${waba}/dataset`, { method: "GET" }));
  if (!id && create) id = extractDatasetId(await graphFetch(`${waba}/dataset`, { method: "POST", body: "{}" }));
  if (id) await cache("meta_dataset_id", id, "Dataset de Events Manager del WABA (descubierto por API)");
  return id;
}

export interface AdAccount {
  id: string; // act_...
  name: string;
  currency: string;
  account_status: number;
}

export async function getAdAccounts({ refresh = false } = {}): Promise<AdAccount[]> {
  const fromEnv = Deno.env.get("META_AD_ACCOUNT_ID");
  if (fromEnv) {
    return fromEnv.split(",").map((s) => {
      const id = s.trim().startsWith("act_") ? s.trim() : `act_${s.trim()}`;
      return { id, name: id, currency: "", account_status: 1 };
    });
  }
  if (!refresh) {
    const fromCache = await cached("meta_ad_accounts");
    if (Array.isArray(fromCache) && fromCache.length) return fromCache;
  }
  const json = await graphFetch(`me/adaccounts?fields=id,name,currency,account_status&limit=100`, { method: "GET" });
  // account_status 1 = activa; 2 = deshabilitada, 3 = sin pagar, etc.
  const accounts: AdAccount[] = (json.data ?? []).filter((a: AdAccount) => a.account_status === 1);
  await cache("meta_ad_accounts", accounts, "Cuentas publicitarias activas accesibles con el token (descubiertas por API)");
  return accounts;
}

// Diagnóstico completo de la conexión, para la pantalla Límites de uso.
export async function diagnose() {
  const result: Record<string, unknown> = {};
  const attempt = async (key: string, fn: () => Promise<unknown>) => {
    try {
      result[key] = await fn();
    } catch (err) {
      result[`${key}Error`] = String(err);
    }
  };
  await attempt("token", () => graphFetch("me?fields=id,name", { method: "GET" }));
  await attempt("permissions", async () => {
    const json = await graphFetch("me/permissions", { method: "GET" });
    return (json.data ?? []).filter((p: any) => p.status === "granted").map((p: any) => p.permission);
  });
  await attempt("waba", () =>
    graphFetch(`${getWabaId()}?fields=id,name,currency,timezone_id,account_review_status`, { method: "GET" })
  );
  await attempt("datasetId", () => getDatasetId());
  await attempt("adAccounts", () => getAdAccounts({ refresh: true }));
  return result;
}
