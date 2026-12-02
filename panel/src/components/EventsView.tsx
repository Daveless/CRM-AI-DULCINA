import { useEffect, useState } from "react";
import { supabase } from "../lib/supabase";
import { FUNNEL_STAGES, STAGE_LABELS, type FunnelStage, type MetaEvent, type StageEventRule } from "../lib/types";
import {
  Badge,
  Button,
  DataTable,
  Field,
  Icon,
  Modal,
  PageHeader,
  SearchInput,
  Select,
  callFunction,
  dateTime,
  money,
  type Column,
  type Tone,
} from "../ui/kit";

const EVENT_NAMES = [
  { value: "Purchase", label: "Purchase (compra)" },
  { value: "Lead", label: "Lead (cliente potencial)" },
  { value: "InitiateCheckout", label: "InitiateCheckout (inicia pago)" },
  { value: "AddToCart", label: "AddToCart (agrega al carrito)" },
  { value: "ViewContent", label: "ViewContent (ve contenido)" },
  { value: "QualifiedLead", label: "QualifiedLead (lead calificado)" },
];

const STATUS: Record<MetaEvent["status"], { label: string; tone: Tone }> = {
  pendiente_datos: { label: "Falta completar", tone: "warn" },
  enviado: { label: "Enviado a Meta", tone: "good" },
  descartado: { label: "Descartado", tone: "neutral" },
  error: { label: "Error", tone: "bad" },
};

type Row = MetaEvent & { wa_id?: string; order_code?: string; to_stage?: FunnelStage };

function CompleteEventModal({ event, onClose }: { event: Row; onClose: () => void }) {
  const [value, setValue] = useState(event.value != null ? String(event.value) : "");
  const [currency, setCurrency] = useState(event.currency ?? "USD");
  const [contentName, setContentName] = useState(String(event.custom_data?.content_name ?? ""));
  const [orderId, setOrderId] = useState(String(event.custom_data?.order_id ?? event.order_code ?? ""));
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send() {
    setSending(true);
    setError(null);
    try {
      const customData: Record<string, unknown> = {};
      if (contentName.trim()) customData.content_name = contentName.trim();
      if (orderId.trim()) customData.order_id = orderId.trim();
      await callFunction("meta-events", {
        action: "send",
        payload: { eventId: event.id, value: Number(value), currency, customData },
      });
      onClose();
    } catch (err) {
      setError(String(err));
    } finally {
      setSending(false);
    }
  }

  return (
    <Modal
      title={`Completar evento ${event.event_name}`}
      subtitle={`Contacto +${event.wa_id ?? ""}${event.to_stage ? ` · entró a ${STAGE_LABELS[event.to_stage]}` : ""}`}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancelar
          </Button>
          <Button variant="primary" icon="send" disabled={sending || value === ""} onClick={send}>
            {sending ? "Enviando…" : "Enviar a Meta"}
          </Button>
        </>
      }
    >
      {error && <div className="alert alert--bad">{error}</div>}
      {!event.ctwa_clid && (
        <div className="alert alert--warn">
          Este contacto no llegó desde un anuncio (no tiene ctwa_clid). El evento se enviará, pero Meta no podrá atribuirlo a
          ninguna campaña.
        </div>
      )}
      <div className="grid-2">
        <Field
          label="Valor"
          hint={event.suggested_value != null ? `Sugerencia: total del pedido ${money(event.suggested_value)}` : undefined}
        >
          <input
            className="input"
            type="number"
            min={0}
            step="0.01"
            value={value}
            placeholder="0.00"
            onChange={(e) => setValue(e.target.value)}
          />
        </Field>
        <Field label="Moneda">
          <Select
            value={currency}
            onChange={setCurrency}
            options={[
              { value: "USD", label: "USD — Dólar" },
              { value: "EUR", label: "EUR — Euro" },
              { value: "COP", label: "COP — Peso colombiano" },
              { value: "PEN", label: "PEN — Sol" },
            ]}
          />
        </Field>
      </div>
      {event.suggested_value != null && (
        <Button size="sm" onClick={() => setValue(String(event.suggested_value))} style={{ marginBottom: 12 }}>
          Usar sugerencia
        </Button>
      )}
      <Field label="Contenido (opcional)" hint="Ej. Caja de rosas + chocolates">
        <input className="input" value={contentName} onChange={(e) => setContentName(e.target.value)} />
      </Field>
      <Field label="ID de pedido (opcional)">
        <input className="input" value={orderId} onChange={(e) => setOrderId(e.target.value)} />
      </Field>
    </Modal>
  );
}

export default function EventsView({ onOpenChat }: { onOpenChat: (conversationId: string) => void }) {
  const [rules, setRules] = useState<StageEventRule[]>([]);
  const [events, setEvents] = useState<Row[]>([]);
  const [statusFilter, setStatusFilter] = useState<MetaEvent["status"] | "all">("pendiente_datos");
  const [search, setSearch] = useState("");
  const [completing, setCompleting] = useState<Row | null>(null);
  const [adding, setAdding] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);

  async function load() {
    const [{ data: r }, { data: e }] = await Promise.all([
      supabase.from("stage_event_rules").select("*").order("created_at"),
      supabase
        .from("meta_events")
        .select("*, conversation:conversations(wa_id), order:orders(order_code), funnel_event:funnel_events(to_stage)")
        .order("created_at", { ascending: false })
        .limit(300),
    ]);
    setRules((r as StageEventRule[]) ?? []);
    setEvents(
      ((e as any[]) ?? []).map((x) => ({
        ...x,
        wa_id: x.conversation?.wa_id,
        order_code: x.order?.order_code,
        to_stage: x.funnel_event?.to_stage,
      })),
    );
  }

  useEffect(() => {
    load();
    const channel = supabase
      .channel("events-view")
      .on("postgres_changes", { event: "*", schema: "public", table: "meta_events" }, load)
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, []);

  async function addRule(stage: FunnelStage) {
    const eventName = adding[stage] ?? "Purchase";
    setError(null);
    const { error } = await supabase.from("stage_event_rules").insert({ stage, event_name: eventName });
    if (error) setError(error.code === "23505" ? `${eventName} ya está configurado en ${STAGE_LABELS[stage]}.` : error.message);
    load();
  }

  async function toggleRule(rule: StageEventRule) {
    await supabase.from("stage_event_rules").update({ enabled: !rule.enabled }).eq("id", rule.id);
    load();
  }

  async function deleteRule(rule: StageEventRule) {
    await supabase.from("stage_event_rules").delete().eq("id", rule.id);
    load();
  }

  async function discard(ev: Row) {
    await callFunction("meta-events", { action: "discard", payload: { eventId: ev.id } }).catch((e) => setError(String(e)));
    load();
  }

  const monthAgo = Date.now() - 30 * 86_400_000;
  const sent30 = events.filter((e) => e.status === "enviado" && e.sent_at && new Date(e.sent_at).getTime() > monthAgo);
  const rows = events.filter((e) => statusFilter === "all" || e.status === statusFilter);

  const columns: Column<Row>[] = [
    {
      key: "contact",
      header: "Contacto",
      sortValue: (e) => e.wa_id ?? "",
      render: (e) => (
        <>
          <button className="link" onClick={() => onOpenChat(e.conversation_id)}>
            +{e.wa_id}
          </button>
          <span className="sub">{e.order_code ?? "Sin pedido"}</span>
        </>
      ),
    },
    {
      key: "event",
      header: "Evento",
      sortValue: (e) => e.event_name,
      render: (e) => (
        <>
          <strong>{e.event_name}</strong>
          {e.to_stage && <span className="sub">Al entrar a {STAGE_LABELS[e.to_stage]}</span>}
        </>
      ),
    },
    {
      key: "attribution",
      header: "Atribución",
      sortValue: (e) => (e.ctwa_clid ? 1 : 0),
      render: (e) => (e.ctwa_clid ? <Badge tone="info">Desde anuncio</Badge> : <Badge>Orgánico</Badge>),
    },
    {
      key: "value",
      header: "Valor",
      numeric: true,
      sortValue: (e) => e.value ?? e.suggested_value ?? 0,
      render: (e) =>
        e.value != null ? (
          `${money(e.value)} ${e.currency ?? ""}`
        ) : (
          <span className="muted">{e.suggested_value != null ? `sug. ${money(e.suggested_value)}` : "—"}</span>
        ),
    },
    {
      key: "status",
      header: "Estado",
      sortValue: (e) => e.status,
      render: (e) => (
        <>
          <Badge tone={STATUS[e.status].tone}>{STATUS[e.status].label}</Badge>
          {e.error && (
            <span className="sub" title={e.error}>
              {e.error.slice(0, 60)}
            </span>
          )}
        </>
      ),
    },
    { key: "created", header: "Creado", sortValue: (e) => e.created_at, render: (e) => dateTime(e.created_at) },
    {
      key: "actions",
      header: "",
      render: (e) =>
        e.status === "pendiente_datos" || e.status === "error" ? (
          <div className="row">
            <Button size="sm" variant="primary" onClick={() => setCompleting(e)}>
              Completar y enviar
            </Button>
            <Button size="sm" variant="ghost" onClick={() => discard(e)}>
              Descartar
            </Button>
          </div>
        ) : null,
    },
  ];

  return (
    <div className="page">
      <PageHeader
        title="Eventos de conversión"
        description="Cuando un contacto entra a una etapa configurada, se crea un evento para enviar a Meta. El operador completa los datos y lo envía; así Meta optimiza los anuncios hacia ventas reales."
        metrics={[
          { label: "Por completar", value: events.filter((e) => e.status === "pendiente_datos").length },
          { label: "Enviados (30 días)", value: sent30.length, tone: "good" },
          { label: "Valor reportado (30 días)", value: money(sent30.reduce((s, e) => s + Number(e.value ?? 0), 0)) },
          { label: "Errores", value: events.filter((e) => e.status === "error").length, tone: "bad" },
        ]}
      />

      {error && <div className="alert alert--bad">{error}</div>}

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card__header">
          <span className="card__title">Configuración por etapa del embudo</span>
          <span className="muted">Qué evento se genera al entrar a cada etapa</span>
        </div>
        <div className="card__body" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))", gap: 10 }}>
          {FUNNEL_STAGES.map((stage) => {
            const stageRules = rules.filter((r) => r.stage === stage);
            return (
              <div key={stage} style={{ border: "1px solid var(--border)", borderRadius: "var(--radius)", padding: 10 }}>
                <div style={{ fontWeight: 600, marginBottom: 8 }}>{STAGE_LABELS[stage]}</div>
                {stageRules.length === 0 && <div className="muted" style={{ marginBottom: 8 }}>Sin eventos</div>}
                {stageRules.map((r) => (
                  <div key={r.id} className="row" style={{ justifyContent: "space-between", marginBottom: 6 }}>
                    <label className="check">
                      <input type="checkbox" checked={r.enabled} onChange={() => toggleRule(r)} />
                      <Badge tone={r.enabled ? "accent" : "neutral"}>{r.event_name}</Badge>
                    </label>
                    <button className="icon-btn" onClick={() => deleteRule(r)} aria-label="Quitar evento">
                      <Icon name="trash" size={14} />
                    </button>
                  </div>
                ))}
                <div className="row" style={{ marginTop: 4 }}>
                  <select
                    className="select"
                    style={{ flex: 1, minWidth: 0, fontSize: 12 }}
                    value={adding[stage] ?? "Purchase"}
                    onChange={(e) => setAdding({ ...adding, [stage]: e.target.value })}
                  >
                    {EVENT_NAMES.map((n) => (
                      <option key={n.value} value={n.value}>
                        {n.label}
                      </option>
                    ))}
                  </select>
                  <Button size="sm" icon="plus" onClick={() => addRule(stage)} aria-label="Agregar evento" />
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div className="toolbar">
        <Select
          value={statusFilter}
          onChange={setStatusFilter}
          options={[
            { value: "pendiente_datos", label: "Por completar" },
            { value: "enviado", label: "Enviados" },
            { value: "error", label: "Con error" },
            { value: "descartado", label: "Descartados" },
            { value: "all", label: "Todos" },
          ]}
        />
      </div>

      <div className="card">
        <div className="card__header">
          <SearchInput value={search} onChange={setSearch} />
          <span className="muted">{rows.length} eventos</span>
        </div>
        <DataTable
          rows={rows}
          columns={columns}
          rowKey={(e) => e.id}
          search={search}
          searchText={(e) => `${e.wa_id ?? ""} ${e.event_name} ${e.order_code ?? ""}`}
          defaultSort={{ key: "created", dir: "desc" }}
          emptyText="No hay eventos en esta vista."
        />
      </div>

      {completing && (
        <CompleteEventModal
          event={completing}
          onClose={() => {
            setCompleting(null);
            load();
          }}
        />
      )}
    </div>
  );
}
