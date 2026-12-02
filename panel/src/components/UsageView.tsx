import { useEffect, useState } from "react";
import { supabase } from "../lib/supabase";
import { Badge, Button, PageHeader, callFunction, dateTime, type Tone } from "../ui/kit";

interface Snapshot {
  source: "marketing_api" | "whatsapp_number";
  data: any;
  captured_at: string;
}

// Límite de conversaciones iniciadas por el negocio (plantillas) a
// clientes únicos en 24 h, según el nivel del número.
const TIER_LIMIT: Record<string, number | null> = {
  TIER_50: 50,
  TIER_250: 250,
  TIER_1K: 1000,
  TIER_2K: 2000,
  TIER_10K: 10000,
  TIER_100K: 100000,
  TIER_UNLIMITED: null,
};

const QUALITY: Record<string, { label: string; tone: Tone; hint: string }> = {
  GREEN: { label: "Alta", tone: "good", hint: "Los clientes responden bien a tus mensajes." },
  YELLOW: { label: "Media", tone: "warn", hint: "Algunos clientes bloquean o reportan. Revisa la frecuencia de plantillas." },
  RED: { label: "Baja", tone: "bad", hint: "Riesgo de que Meta baje tu nivel o pause plantillas." },
  UNKNOWN: { label: "Sin datos", tone: "neutral", hint: "Aún no hay suficientes envíos para calificar." },
};

function Meter({ label, pct, detail }: { label: string; pct: number | null; detail?: string }) {
  const value = pct == null ? 0 : Math.min(100, Math.max(0, pct));
  const color = value >= 90 ? "var(--bad)" : value >= 70 ? "var(--warn)" : "var(--good)";
  return (
    <div style={{ marginBottom: 14 }}>
      <div className="row" style={{ justifyContent: "space-between", marginBottom: 4 }}>
        <span style={{ fontWeight: 500 }}>{label}</span>
        <span style={{ fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>{pct == null ? "—" : `${Math.round(value)}%`}</span>
      </div>
      <div style={{ height: 8, borderRadius: 4, background: "var(--surface-2)", overflow: "hidden" }}>
        <div style={{ width: `${value}%`, height: "100%", background: color }} />
      </div>
      {detail && <div className="muted" style={{ fontSize: 11.5, marginTop: 3 }}>{detail}</div>}
    </div>
  );
}

const REQUIRED_PERMISSIONS = [
  { key: "whatsapp_business_messaging", use: "Enviar y recibir mensajes" },
  { key: "whatsapp_business_management", use: "Plantillas y número" },
  { key: "whatsapp_business_manage_events", use: "Eventos de conversión" },
  { key: "ads_read", use: "Gasto y nombres de anuncios" },
  { key: "business_management", use: "Activos del portafolio" },
];

interface Diagnosis {
  token?: { id: string; name: string };
  tokenError?: string;
  permissions?: string[];
  permissionsError?: string;
  waba?: { id: string; name: string; currency?: string };
  wabaError?: string;
  datasetId?: string | null;
  datasetIdError?: string;
  adAccounts?: { id: string; name: string; currency: string }[];
  adAccountsError?: string;
}

function ConnectionCard() {
  const [diag, setDiag] = useState<Diagnosis | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function check() {
    setChecking(true);
    setError(null);
    try {
      setDiag(await callFunction<Diagnosis>("ads-sync", { action: "diagnose" }));
    } catch (err) {
      setError(String(err));
    } finally {
      setChecking(false);
    }
  }

  const ok = (v: unknown, err?: string) =>
    err ? <Badge tone="bad">Error</Badge> : v ? <Badge tone="good">OK</Badge> : <Badge tone="warn">No encontrado</Badge>;

  return (
    <div className="card" style={{ marginBottom: 16 }}>
      <div className="card__header">
        <span className="card__title">Conexión con Meta</span>
        <Button size="sm" icon="refresh" onClick={check} disabled={checking}>
          {checking ? "Verificando…" : "Verificar conexión"}
        </Button>
      </div>
      <div className="card__body">
        {error && <div className="alert alert--bad">{error}</div>}
        {!diag ? (
          <div className="muted">
            Solo se necesitan el token y el WABA_ID; el dataset de eventos y las cuentas publicitarias se descubren con el propio
            token.
          </div>
        ) : (
          <div className="grid-2">
            <div className="stack" style={{ gap: 8 }}>
              <div className="row" style={{ justifyContent: "space-between" }}>
                <span>Token {diag.token ? <span className="muted">({diag.token.name})</span> : null}</span>
                {ok(diag.token, diag.tokenError)}
              </div>
              {diag.tokenError && <div className="alert alert--bad">{diag.tokenError}</div>}
              <div className="row" style={{ justifyContent: "space-between" }}>
                <span>Cuenta de WhatsApp {diag.waba && <span className="muted">({diag.waba.name})</span>}</span>
                {ok(diag.waba, diag.wabaError)}
              </div>
              <div className="row" style={{ justifyContent: "space-between" }}>
                <span>Dataset de eventos {diag.datasetId && <span className="muted">({diag.datasetId})</span>}</span>
                {ok(diag.datasetId, diag.datasetIdError)}
              </div>
              {!diag.datasetId && !diag.datasetIdError && (
                <div className="muted" style={{ fontSize: 12 }}>Se creará automáticamente al enviar el primer evento.</div>
              )}
              <div className="row" style={{ justifyContent: "space-between" }}>
                <span>Cuentas publicitarias</span>
                {ok(diag.adAccounts?.length, diag.adAccountsError)}
              </div>
              {diag.adAccounts?.map((a) => (
                <div key={a.id} className="muted" style={{ fontSize: 12 }}>
                  {a.name} · {a.id} · {a.currency}
                </div>
              ))}
            </div>
            <div>
              <div className="section-title">Permisos del token</div>
              {REQUIRED_PERMISSIONS.map((p) => {
                const granted = diag.permissions?.includes(p.key);
                return (
                  <div key={p.key} className="row" style={{ justifyContent: "space-between", marginBottom: 6 }}>
                    <span>
                      <code style={{ fontSize: 12 }}>{p.key}</code>
                      <span className="sub muted" style={{ display: "block", fontSize: 11.5 }}>
                        {p.use}
                      </span>
                    </span>
                    {diag.permissions ? (
                      <Badge tone={granted ? "good" : "bad"}>{granted ? "Concedido" : "Falta"}</Badge>
                    ) : (
                      <Badge>—</Badge>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default function UsageView() {
  const [whatsapp, setWhatsapp] = useState<Snapshot | null>(null);
  const [marketing, setMarketing] = useState<Snapshot | null>(null);
  const [sent24h, setSent24h] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    const latest = async (source: Snapshot["source"]) => {
      const { data } = await supabase
        .from("api_usage_snapshots")
        .select("*")
        .eq("source", source)
        .order("captured_at", { ascending: false })
        .limit(1);
      return (data?.[0] as Snapshot) ?? null;
    };
    setWhatsapp(await latest("whatsapp_number"));
    setMarketing(await latest("marketing_api"));

    // Conversaciones iniciadas con plantilla en las últimas 24 h (clientes únicos).
    const since = new Date(Date.now() - 86_400_000).toISOString();
    const { data: msgs } = await supabase
      .from("messages")
      .select("conversation_id")
      .not("template_name", "is", null)
      .gte("created_at", since);
    setSent24h(new Set((msgs ?? []).map((m) => m.conversation_id)).size);
  }

  useEffect(() => {
    load();
  }, []);

  async function refresh() {
    setRefreshing(true);
    setError(null);
    try {
      const r = await callFunction<{ whatsappError?: string; marketingError?: string }>("ads-sync", { action: "usage" });
      const errs = [r.whatsappError && `WhatsApp: ${r.whatsappError}`, r.marketingError && `Marketing API: ${r.marketingError}`].filter(
        Boolean,
      );
      if (errs.length) setError(errs.join(" · "));
      await load();
    } catch (err) {
      setError(String(err));
    } finally {
      setRefreshing(false);
    }
  }

  const wa = whatsapp?.data ?? {};
  const tier = wa.messaging_limit_tier as string | undefined;
  const limit = tier ? TIER_LIMIT[tier] : undefined;
  const quality = QUALITY[wa.quality_rating ?? "UNKNOWN"] ?? QUALITY.UNKNOWN;

  // X-Business-Use-Case-Usage: { "<business_id>": [{ type, call_count, total_cputime, total_time, estimated_time_to_regain_access }] }
  const buc = marketing?.data?.business_use_case ?? null;
  const bucEntries: any[] = buc && typeof buc === "object" ? Object.values(buc).flat() : [];
  const app = marketing?.data?.app ?? null;
  const adAccount = marketing?.data?.ad_account ?? null;

  return (
    <div className="page">
      <PageHeader
        title="Límites de uso"
        description="Capacidad del número de WhatsApp y cuota de la Marketing API (la que usa el panel de anuncios para leer gasto)."
        metrics={[
          { label: "Plantillas a clientes únicos (24 h)", value: limit ? `${sent24h} / ${limit.toLocaleString("es-EC")}` : sent24h },
          { label: "Calidad del número", value: quality.label, tone: quality.tone === "bad" ? "bad" : quality.tone === "good" ? "good" : undefined },
          { label: "Nivel de mensajería", value: tier?.replace("TIER_", "") ?? "—" },
        ]}
        actions={
          <Button variant="primary" icon="refresh" onClick={refresh} disabled={refreshing}>
            {refreshing ? "Consultando…" : "Actualizar desde Meta"}
          </Button>
        }
      />

      {error && <div className="alert alert--bad">{error}</div>}

      <ConnectionCard />

      <div className="grid-2" style={{ alignItems: "start" }}>
        <div className="card">
          <div className="card__header">
            <span className="card__title">Número de WhatsApp</span>
            <span className="muted">{whatsapp ? dateTime(whatsapp.captured_at) : "Sin consultar"}</span>
          </div>
          <div className="card__body">
            {!whatsapp ? (
              <div className="empty">Pulsa "Actualizar desde Meta" para consultar el estado del número.</div>
            ) : (
              <>
                <div style={{ marginBottom: 12 }}>
                  <div style={{ fontWeight: 700, fontSize: 15 }}>{wa.verified_name ?? "—"}</div>
                  <div className="muted">{wa.display_phone_number}</div>
                </div>
                <Meter
                  label="Conversaciones iniciadas por el negocio (24 h)"
                  pct={limit ? (sent24h / limit) * 100 : null}
                  detail={
                    limit
                      ? `${sent24h} de ${limit.toLocaleString("es-EC")} clientes únicos. Las respuestas dentro de 24 h no cuentan.`
                      : "Sin límite en este nivel."
                  }
                />
                <div className="row" style={{ justifyContent: "space-between", marginBottom: 8 }}>
                  <span>Calidad</span>
                  <Badge tone={quality.tone}>{quality.label}</Badge>
                </div>
                <div className="muted" style={{ fontSize: 12, marginBottom: 12 }}>
                  {quality.hint}
                </div>
                <div className="row" style={{ justifyContent: "space-between", marginBottom: 8 }}>
                  <span>Rendimiento (throughput)</span>
                  <Badge>{wa.throughput?.level ?? "—"}</Badge>
                </div>
                <div className="row" style={{ justifyContent: "space-between" }}>
                  <span>Estado del nombre</span>
                  <Badge tone={wa.name_status === "APPROVED" ? "good" : "warn"}>{wa.name_status ?? "—"}</Badge>
                </div>
              </>
            )}
          </div>
        </div>

        <div className="card">
          <div className="card__header">
            <span className="card__title">Marketing API (ads_read)</span>
            <span className="muted">{marketing ? dateTime(marketing.captured_at) : "Sin consultar"}</span>
          </div>
          <div className="card__body">
            <p className="muted" style={{ marginTop: 0, fontSize: 12.5 }}>
              El "Marketing API Access Tier" define cuántas llamadas puede hacer la app por hora. En nivel estándar sobra para
              sincronizar gasto unas pocas veces al día. Si una barra llega a 100%, Meta bloquea temporalmente las consultas.
            </p>
            {!marketing ? (
              <div className="empty">Sin datos todavía.</div>
            ) : (
              <>
                {bucEntries.map((e, i) => (
                  <div key={i}>
                    <div className="section-title" style={{ marginTop: 6 }}>
                      Uso por caso: {e.type}
                    </div>
                    <Meter label="Llamadas" pct={e.call_count} />
                    <Meter label="Tiempo de CPU" pct={e.total_cputime} />
                    <Meter
                      label="Tiempo total"
                      pct={e.total_time}
                      detail={e.estimated_time_to_regain_access ? `Bloqueado: ~${e.estimated_time_to_regain_access} min para recuperar acceso` : undefined}
                    />
                  </div>
                ))}
                {app && typeof app === "object" && (
                  <>
                    <div className="section-title" style={{ marginTop: 6 }}>
                      Uso de la app
                    </div>
                    <Meter label="Llamadas" pct={app.call_count} />
                    <Meter label="Tiempo de CPU" pct={app.total_cputime} />
                  </>
                )}
                {adAccount && typeof adAccount === "object" && (
                  <>
                    <div className="section-title" style={{ marginTop: 6 }}>
                      Cuenta publicitaria
                    </div>
                    <Meter label="Uso" pct={adAccount.acc_id_util_pct} />
                  </>
                )}
                {bucEntries.length === 0 && !app && !adAccount && (
                  <div className="muted">Meta no devolvió encabezados de uso en la última consulta (uso muy bajo).</div>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
