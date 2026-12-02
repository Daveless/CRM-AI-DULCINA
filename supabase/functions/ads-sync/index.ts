// Sincroniza metadatos y gasto diario de anuncios (permiso ads_read) y toma
// una instantánea de los límites de uso. Acciones:
//   sync  { days?: number }  -> anuncios + insights de los últimos N días (default 30)
//   usage                    -> solo límites (número de WhatsApp + cuota Marketing API)
import { getPhoneNumberInfo, graphFetch, graphFetchWithHeaders } from "../_shared/whatsapp-gateway.ts";
import { diagnose, getAdAccounts } from "../_shared/meta-config.ts";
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

const stripBase = (url: string) => url.replace(/^https:\/\/graph\.facebook\.com\/v[\d.]+\//, "");

function parseUsageHeaders(headers: Headers) {
  const parse = (name: string) => {
    const raw = headers.get(name);
    if (!raw) return null;
    try {
      return JSON.parse(raw);
    } catch {
      return raw;
    }
  };
  return {
    business_use_case: parse("x-business-use-case-usage"),
    app: parse("x-app-usage"),
    ad_account: parse("x-ad-account-usage"),
  };
}

async function syncAds(days: number) {
  const accounts = await getAdAccounts({ refresh: true });
  const until = new Date();
  const since = new Date(Date.now() - days * 86400_000);
  const fmt = (d: Date) => d.toISOString().slice(0, 10);

  let lastHeaders: Headers | null = null;
  let rows = 0;
  const adMeta = new Map<string, any>();

  // Insights diarios por anuncio, en todas las cuentas activas accesibles.
  for (const account of accounts) {
  let path: string | null =
    `${account.id}/insights?level=ad&time_increment=1&limit=500` +
    `&fields=ad_id,ad_name,adset_name,campaign_id,campaign_name,spend,impressions,clicks,account_currency` +
    `&time_range=${encodeURIComponent(JSON.stringify({ since: fmt(since), until: fmt(until) }))}`;
  while (path) {
    const { json, headers } = await graphFetchWithHeaders(path, { method: "GET" });
    lastHeaders = headers;
    for (const r of json.data ?? []) {
      rows++;
      adMeta.set(r.ad_id, r);
      const { error } = await supabase.from("ad_insights_daily").upsert(
        {
          ad_id: r.ad_id,
          date: r.date_start,
          spend: Number(r.spend ?? 0),
          impressions: Number(r.impressions ?? 0),
          clicks: Number(r.clicks ?? 0),
          currency: r.account_currency ?? null,
          synced_at: new Date().toISOString(),
        },
        { onConflict: "ad_id,date" },
      );
      if (error) throw error;
    }
    path = json.paging?.next ? stripBase(json.paging.next) : null;
  }
  }

  // Anuncios que llegaron por WhatsApp aunque no tengan gasto en el rango.
  const { data: attributed } = await supabase.from("lead_attributions").select("source_id").not("source_id", "is", null);
  const adIds = new Set<string>([...adMeta.keys(), ...(attributed ?? []).map((a) => a.source_id as string)]);

  for (const adId of adIds) {
    try {
      const ad = await graphFetch(
        `${adId}?fields=name,status,adset{name},campaign{id,name},creative{thumbnail_url}`,
        { method: "GET" },
      );
      await supabase.from("ads").upsert({
        ad_id: adId,
        name: ad.name,
        status: ad.status,
        adset_name: ad.adset?.name ?? null,
        campaign_id: ad.campaign?.id ?? null,
        campaign_name: ad.campaign?.name ?? null,
        thumbnail_url: ad.creative?.thumbnail_url ?? null,
        synced_at: new Date().toISOString(),
      });
    } catch (err) {
      // Anuncio de otra cuenta o borrado: se guarda lo que haya de insights.
      const r = adMeta.get(adId);
      if (r) {
        await supabase.from("ads").upsert({
          ad_id: adId,
          name: r.ad_name,
          adset_name: r.adset_name,
          campaign_id: r.campaign_id,
          campaign_name: r.campaign_name,
          synced_at: new Date().toISOString(),
        });
      } else {
        console.error("ad_fetch_failed", adId, err);
      }
    }
  }

  if (lastHeaders) {
    await supabase.from("api_usage_snapshots").insert({ source: "marketing_api", data: parseUsageHeaders(lastHeaders) });
  }
  return { insightRows: rows, ads: adIds.size, accounts: accounts.map((a) => a.name) };
}

async function snapshotUsage() {
  const result: Record<string, unknown> = {};
  try {
    const phone = await getPhoneNumberInfo();
    await supabase.from("api_usage_snapshots").insert({ source: "whatsapp_number", data: phone });
    result.whatsapp = phone;
  } catch (err) {
    result.whatsappError = String(err);
  }
  try {
    const [account] = await getAdAccounts();
    if (!account) throw new Error("no_ad_accounts: el token no tiene acceso a ninguna cuenta publicitaria activa");
    const { headers } = await graphFetchWithHeaders(`${account.id}?fields=name`, { method: "GET" });
    const usage = parseUsageHeaders(headers);
    await supabase.from("api_usage_snapshots").insert({ source: "marketing_api", data: usage });
    result.marketing = usage;
  } catch (err) {
    result.marketingError = String(err);
  }
  return result;
}

Deno.serve(withOperatorAuth(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return reply({ error: "method_not_allowed" }, 405);
  try {
    const { action, payload } = await req.json().catch(() => ({ action: "sync" }));
    if (action === "usage") return reply({ ok: true, ...(await snapshotUsage()) });
    if (action === "diagnose") return reply({ ok: true, ...(await diagnose()) });
    if (action === "sync") return reply({ ok: true, ...(await syncAds(Number(payload?.days ?? 30))) });
    return reply({ ok: false, error: `unknown_action:${action}` }, 400);
  } catch (err) {
    return reply({ ok: false, error: String(err) }, 500);
  }
}));
