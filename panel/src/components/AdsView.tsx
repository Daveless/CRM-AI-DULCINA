import { useEffect, useState } from "react";
import { supabase } from "../lib/supabase";
import { STAGE_LABELS, type FunnelStage } from "../lib/types";
import {
  Badge,
  Button,
  DataTable,
  Modal,
  PageHeader,
  Score,
  SearchInput,
  Select,
  callFunction,
  dateTime,
  money,
  type Column,
} from "../ui/kit";

interface AdRow {
  ad_id: string;
  ad_name: string;
  campaign_name: string | null;
  headline: string | null;
  thumbnail_url: string | null;
  leads: number;
  orders_count: number;
  won_count: number;
  revenue: number;
  collected: number;
  spend: number;
  roas: number | null;
  cost_per_lead: number | null;
  conversion_rate: number | null;
}

interface AttributedContact {
  id: string;
  conversation_id: string;
  created_at: string;
  wa_id: string;
  funnel_stage: FunnelStage;
}

type Range = "7" | "30" | "90" | "month" | "all";

function rangeDates(r: Range): { from: string; to: string } {
  const fmt = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: "America/Guayaquil" });
  const today = new Date();
  if (r === "all") return { from: "2000-01-01", to: fmt(today) };
  if (r === "month") return { from: fmt(new Date(today.getFullYear(), today.getMonth(), 1)), to: fmt(today) };
  return { from: fmt(new Date(Date.now() - (Number(r) - 1) * 86_400_000)), to: fmt(today) };
}

export default function AdsView({ onOpenChat }: { onOpenChat: (conversationId: string) => void }) {
  const [range, setRange] = useState<Range>("30");
  const [rows, setRows] = useState<AdRow[]>([]);
  const [search, setSearch] = useState("");
  const [onlyAds, setOnlyAds] = useState<"all" | "ads">("all");
  const [syncing, setSyncing] = useState(false);
  const [message, setMessage] = useState<{ tone: "good" | "bad"; text: string } | null>(null);
  const [detail, setDetail] = useState<AdRow | null>(null);
  const [contacts, setContacts] = useState<AttributedContact[]>([]);
  const [lastSync, setLastSync] = useState<string | null>(null);

  async function load() {
    const { from, to } = rangeDates(range);
    const { data, error } = await supabase.rpc("ad_performance", { p_from: from, p_to: to });
    if (error) setMessage({ tone: "bad", text: error.message });
    setRows(((data as AdRow[]) ?? []).map((r) => ({ ...r, revenue: Number(r.revenue), collected: Number(r.collected), spend: Number(r.spend) })));
    const { data: s } = await supabase.from("ads").select("synced_at").order("synced_at", { ascending: false }).limit(1);
    setLastSync(s?.[0]?.synced_at ?? null);
  }

  useEffect(() => {
    load();
  }, [range]);

  async function sync() {
    setSyncing(true);
    setMessage(null);
    try {
      const days = range === "all" ? 365 : range === "month" ? 31 : Number(range);
      const r = await callFunction<{ ads: number; insightRows: number }>("ads-sync", { action: "sync", payload: { days } });
      setMessage({ tone: "good", text: `Sincronizados ${r.ads} anuncios y ${r.insightRows} filas de gasto diario.` });
      load();
    } catch (err) {
      setMessage({ tone: "bad", text: String(err) });
    } finally {
      setSyncing(false);
    }
  }

  async function openDetail(row: AdRow) {
    setDetail(row);
    setContacts([]);
    if (row.ad_id === "organico") return;
    const { data } = await supabase
      .from("lead_attributions")
      // !fk explícito: conversations también apunta a lead_attributions (current_attribution_id).
      .select("id, conversation_id, created_at, conversation:conversations!lead_attributions_conversation_id_fkey(wa_id, funnel_stage)")
      .eq("source_id", row.ad_id)
      .order("created_at", { ascending: false });
    setContacts(
      ((data as any[]) ?? []).map((a) => ({
        id: a.id,
        conversation_id: a.conversation_id,
        created_at: a.created_at,
        wa_id: a.conversation?.wa_id,
        funnel_stage: a.conversation?.funnel_stage,
      })),
    );
  }

  const visible = rows.filter((r) => onlyAds === "all" || r.ad_id !== "organico");
  const adRows = rows.filter((r) => r.ad_id !== "organico");
  const totalRevenue = rows.reduce((s, r) => s + r.revenue, 0);
  const adRevenue = adRows.reduce((s, r) => s + r.revenue, 0);
  const totalSpend = adRows.reduce((s, r) => s + r.spend, 0);
  const totalLeads = adRows.reduce((s, r) => s + Number(r.leads), 0);
  const roas = totalSpend > 0 ? adRevenue / totalSpend : null;

  const columns: Column<AdRow>[] = [
    {
      key: "name",
      header: "Anuncio",
      sortValue: (r) => r.ad_name,
      width: "28%",
      render: (r) => (
        <div className="row" style={{ alignItems: "flex-start" }}>
          {r.thumbnail_url ? (
            <img src={r.thumbnail_url} alt="" width={34} height={34} style={{ borderRadius: 6, objectFit: "cover", flexShrink: 0 }} />
          ) : (
            <span
              style={{ width: 34, height: 34, borderRadius: 6, background: "var(--surface-2)", flexShrink: 0, display: "inline-block" }}
            />
          )}
          <div style={{ minWidth: 0 }}>
            <button className="link" onClick={() => openDetail(r)}>
              {r.ad_name}
            </button>
            <span className="sub">
              {r.ad_id === "organico" ? "Sin anuncio de origen" : `${r.campaign_name ?? "Campaña sin sincronizar"} · ${r.ad_id}`}
            </span>
          </div>
        </div>
      ),
    },
    { key: "leads", header: "Leads", numeric: true, sortValue: (r) => Number(r.leads), render: (r) => r.leads },
    {
      key: "orders",
      header: "Pedidos",
      numeric: true,
      sortValue: (r) => Number(r.orders_count),
      render: (r) => (
        <>
          {r.orders_count}
          <span className="sub">{r.won_count} ganados</span>
        </>
      ),
    },
    {
      key: "conversion",
      header: "Conversión",
      numeric: true,
      sortValue: (r) => r.conversion_rate,
      render: (r) => <Score value={r.conversion_rate != null ? Number(r.conversion_rate) : null} good={20} warn={8} format={(n) => `${n}%`} />,
    },
    {
      key: "revenue",
      header: "Monto ganado",
      numeric: true,
      sortValue: (r) => r.revenue,
      render: (r) => (
        <>
          <strong>{money(r.revenue)}</strong>
          <span className="sub">Cobrado {money(r.collected)}</span>
        </>
      ),
    },
    {
      key: "spend",
      header: "Gasto",
      numeric: true,
      sortValue: (r) => r.spend,
      render: (r) =>
        r.ad_id === "organico" ? (
          <span className="muted">—</span>
        ) : (
          <>
            {money(r.spend)}
            <span className="sub">{r.cost_per_lead != null ? `${money(r.cost_per_lead)} / lead` : "—"}</span>
          </>
        ),
    },
    {
      key: "roas",
      header: "ROAS",
      numeric: true,
      sortValue: (r) => (r.roas != null ? Number(r.roas) : null),
      render: (r) => <Score value={r.roas != null ? Number(r.roas) : null} good={3} warn={1} format={(n) => `${n.toFixed(1)}x`} />,
    },
  ];

  return (
    <div className="page">
      <PageHeader
        title="Anuncios"
        description={
          <>
            Monto ganado por cada anuncio Click-to-WhatsApp: el chat queda atado al anuncio del que vino y cada pedido hereda
            esa atribución. ROAS = monto ganado ÷ gasto.
            {lastSync && <span className="muted"> Última sincronización: {dateTime(lastSync)}.</span>}
          </>
        }
        metrics={[
          { label: "Monto ganado (anuncios)", value: money(adRevenue), tone: "good" },
          { label: "Monto ganado (total)", value: money(totalRevenue) },
          { label: "Gasto en anuncios", value: money(totalSpend) },
          { label: "ROAS", value: roas != null ? `${roas.toFixed(2)}x` : "—", tone: roas != null && roas < 1 ? "bad" : undefined },
          { label: "Leads de anuncios", value: totalLeads },
        ]}
      />

      <div className="toolbar">
        <Select
          value={range}
          onChange={setRange}
          options={[
            { value: "7", label: "Últimos 7 días" },
            { value: "30", label: "Últimos 30 días" },
            { value: "90", label: "Últimos 90 días" },
            { value: "month", label: "Este mes" },
            { value: "all", label: "Todo el historial" },
          ]}
        />
        <Select
          value={onlyAds}
          onChange={setOnlyAds}
          options={[
            { value: "all", label: "Anuncios + orgánico" },
            { value: "ads", label: "Solo anuncios" },
          ]}
        />
        <div className="toolbar__spacer" />
        <Button variant="primary" icon="refresh" onClick={sync} disabled={syncing}>
          {syncing ? "Sincronizando…" : "Sincronizar gasto con Meta"}
        </Button>
      </div>

      {message && <div className={`alert alert--${message.tone}`}>{message.text}</div>}

      <div className="card">
        <div className="card__header">
          <SearchInput value={search} onChange={setSearch} />
          <span className="muted">{visible.length} filas</span>
        </div>
        <DataTable
          rows={visible}
          columns={columns}
          rowKey={(r) => r.ad_id}
          search={search}
          searchText={(r) => `${r.ad_name} ${r.campaign_name ?? ""} ${r.headline ?? ""} ${r.ad_id}`}
          defaultSort={{ key: "revenue", dir: "desc" }}
          emptyText="Aún no hay leads atribuidos en este rango. Los chats que lleguen desde un anuncio aparecerán aquí."
        />
      </div>

      {detail && (
        <Modal title={detail.ad_name} subtitle={detail.campaign_name ?? detail.headline ?? undefined} onClose={() => setDetail(null)} wide>
          <div className="stat-grid" style={{ marginBottom: 16, gridTemplateColumns: "repeat(5, 1fr)" }}>
            <div className="stat">
              <div className="stat__label">Leads</div>
              <div className="stat__value">{detail.leads}</div>
            </div>
            <div className="stat">
              <div className="stat__label">Ganados</div>
              <div className="stat__value">{detail.won_count}</div>
            </div>
            <div className="stat">
              <div className="stat__label">Monto ganado</div>
              <div className="stat__value">{money(detail.revenue)}</div>
            </div>
            <div className="stat">
              <div className="stat__label">Gasto</div>
              <div className="stat__value">{money(detail.spend)}</div>
            </div>
            <div className="stat">
              <div className="stat__label">ROAS</div>
              <div className="stat__value">{detail.roas != null ? `${Number(detail.roas).toFixed(2)}x` : "—"}</div>
            </div>
          </div>
          {detail.ad_id === "organico" ? (
            <p className="muted">Contactos que escribieron sin pasar por un anuncio.</p>
          ) : (
            <>
              <div className="section-title">Contactos atribuidos (todo el historial)</div>
              <DataTable
                rows={contacts}
                rowKey={(c) => c.id}
                onRowClick={(c) => {
                  setDetail(null);
                  onOpenChat(c.conversation_id);
                }}
                columns={[
                  { key: "wa", header: "Contacto", render: (c) => <span className="link">+{c.wa_id}</span> },
                  {
                    key: "stage",
                    header: "Etapa actual",
                    render: (c) => (c.funnel_stage ? <Badge tone="accent">{STAGE_LABELS[c.funnel_stage]}</Badge> : "—"),
                  },
                  { key: "date", header: "Llegó", sortValue: (c) => c.created_at, render: (c) => dateTime(c.created_at) },
                ]}
                emptyText="Sin contactos."
              />
            </>
          )}
        </Modal>
      )}
    </div>
  );
}
