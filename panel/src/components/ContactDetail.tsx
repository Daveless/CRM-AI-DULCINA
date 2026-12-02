import { useEffect, useState, type ReactNode } from "react";
import { supabase } from "../lib/supabase";
import type { Conversation, FunnelStage, LeadAttribution, MetaEvent, Order } from "../lib/types";
import { ORDER_STATUS_LABELS, STAGE_LABELS } from "../lib/types";
import { Badge, Button, Field, Icon, dateTime, money, type Tone } from "../ui/kit";

interface ContactStats {
  customer_id: string;
  wa_id: string;
  full_name: string | null;
  email: string | null;
  first_contact_at: string;
  orders_count: number;
  won_count: number;
  lost_count: number;
  revenue: number;
  collected: number;
  avg_ticket: number;
  last_order_at: string | null;
  inbound_count: number;
  outbound_count: number;
  template_count: number;
  last_message_at: string | null;
}

interface FunnelEvent {
  id: string;
  from_stage: FunnelStage | null;
  to_stage: FunnelStage;
  reset: boolean;
  created_at: string;
}

interface TemplateMessage {
  id: string;
  template_name: string;
  status: string | null;
  created_at: string;
}

const ORDER_TONE: Record<string, Tone> = {
  entregado: "good",
  confirmado: "accent",
  en_ruta: "accent",
  pendiente_confirmacion: "warn",
  rechazado: "bad",
  cancelado: "bad",
};

interface Props {
  conversation: Conversation;
  onClose: () => void;
}

export default function ContactDetail({ conversation, onClose }: Props) {
  const [stats, setStats] = useState<ContactStats | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [events, setEvents] = useState<FunnelEvent[]>([]);
  const [attributions, setAttributions] = useState<LeadAttribution[]>([]);
  const [templates, setTemplates] = useState<TemplateMessage[]>([]);
  const [metaEvents, setMetaEvents] = useState<MetaEvent[]>([]);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [optOut, setOptOut] = useState(false);
  const [saved, setSaved] = useState(false);

  const customerId = conversation.customer_id;

  useEffect(() => {
    if (!customerId) return;
    async function load() {
      const [statsRes, ordersRes, eventsRes, attrRes, tplRes, metaRes, custRes] = await Promise.all([
        supabase.from("contact_stats").select("*").eq("customer_id", customerId).maybeSingle(),
        supabase.from("orders").select("*").eq("customer_id", customerId).order("created_at", { ascending: false }),
        supabase
          .from("funnel_events")
          .select("id, from_stage, to_stage, reset, created_at")
          .eq("conversation_id", conversation.id)
          .order("created_at", { ascending: false }),
        supabase.from("lead_attributions").select("*").eq("customer_id", customerId).order("created_at", { ascending: false }),
        supabase
          .from("messages")
          .select("id, template_name, status, created_at")
          .eq("conversation_id", conversation.id)
          .not("template_name", "is", null)
          .order("created_at", { ascending: false }),
        supabase.from("meta_events").select("*").eq("conversation_id", conversation.id).order("created_at", { ascending: false }),
        supabase.from("customers").select("marketing_opt_out").eq("id", customerId).single(),
      ]);
      const s = statsRes.data as ContactStats | null;
      setStats(s);
      setName(s?.full_name ?? "");
      setEmail(s?.email ?? "");
      setOptOut(!!custRes.data?.marketing_opt_out);
      setOrders((ordersRes.data as Order[]) ?? []);
      setEvents((eventsRes.data as FunnelEvent[]) ?? []);
      setAttributions((attrRes.data as LeadAttribution[]) ?? []);
      setTemplates((tplRes.data as TemplateMessage[]) ?? []);
      setMetaEvents((metaRes.data as MetaEvent[]) ?? []);
    }
    load();
  }, [customerId, conversation.id]);

  async function saveContact() {
    if (!customerId) return;
    await supabase
      .from("customers")
      .update({ full_name: name.trim() || null, email: email.trim() || null, marketing_opt_out: optOut })
      .eq("id", customerId);
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  }

  return (
    <aside className="drawer">
      <div className="card__header" style={{ position: "sticky", top: 0, background: "var(--surface)", zIndex: 1 }}>
        <div className="row">
          <Icon name="user" />
          <div>
            <div className="card__title">{stats?.full_name || `+${conversation.wa_id}`}</div>
            <div className="muted" style={{ fontSize: 12 }}>
              +{conversation.wa_id} · <Badge tone="accent">{STAGE_LABELS[conversation.funnel_stage]}</Badge>
            </div>
          </div>
        </div>
        <button className="icon-btn" onClick={onClose} aria-label="Cerrar">
          <Icon name="close" />
        </button>
      </div>

      {!customerId ? (
        <div className="empty">Esta conversación no tiene un cliente asociado.</div>
      ) : (
        <div className="card__body stack" style={{ gap: 18 }}>
          <Section title="Ventas">
            <div className="stat-grid">
              <Stat label="Pedidos" value={stats?.orders_count ?? 0} />
              <Stat label="Ganados" value={stats?.won_count ?? 0} />
              <Stat label="Perdidos" value={stats?.lost_count ?? 0} />
              <Stat label="Ingreso" value={money(stats?.revenue)} />
              <Stat label="Cobrado" value={money(stats?.collected)} />
              <Stat label="Ticket prom." value={money(stats?.avg_ticket)} />
            </div>
          </Section>

          <Section title="Interacciones">
            <div className="stat-grid">
              <Stat label="Recibidos" value={stats?.inbound_count ?? 0} />
              <Stat label="Enviados" value={stats?.outbound_count ?? 0} />
              <Stat label="Plantillas" value={stats?.template_count ?? 0} />
            </div>
            <div className="muted" style={{ fontSize: 12, marginTop: 6 }}>
              Primer contacto {dateTime(stats?.first_contact_at)} · Último mensaje {dateTime(stats?.last_message_at)}
            </div>
          </Section>

          <Section title="Origen">
            {attributions.length === 0 ? (
              <Badge>Orgánico: no llegó desde un anuncio</Badge>
            ) : (
              attributions.map((a) => (
                <div key={a.id} style={{ marginBottom: 8 }}>
                  <div className="row">
                    <Badge tone="info">Anuncio</Badge>
                    <strong>{a.headline || a.source_id}</strong>
                    {a.id === conversation.current_attribution_id && <Badge tone="good">Vigente</Badge>}
                  </div>
                  <div className="muted" style={{ fontSize: 11.5, marginTop: 2 }}>
                    ad_id {a.source_id ?? "—"} · {dateTime(a.created_at)}
                    {!a.ctwa_clid && " · sin ctwa_clid"}
                  </div>
                </div>
              ))
            )}
          </Section>

          <Section title={`Pedidos (${orders.length})`}>
            {orders.length === 0 ? (
              <span className="muted">Sin pedidos.</span>
            ) : (
              orders.map((o) => (
                <div key={o.id} className="row" style={{ justifyContent: "space-between", marginBottom: 6 }}>
                  <div>
                    <div style={{ fontWeight: 600 }}>{o.order_code}</div>
                    <Badge tone={ORDER_TONE[o.status] ?? "neutral"}>{ORDER_STATUS_LABELS[o.status]}</Badge>
                  </div>
                  <strong>{money(o.total)}</strong>
                </div>
              ))
            )}
          </Section>

          <Section title="Historial del embudo">
            {events.length === 0 ? (
              <span className="muted">Sin movimientos.</span>
            ) : (
              events.map((e) => (
                <div key={e.id} style={{ fontSize: 12.5, marginBottom: 4 }}>
                  {e.from_stage ? STAGE_LABELS[e.from_stage] : "—"} → <strong>{STAGE_LABELS[e.to_stage]}</strong>
                  {e.reset && " (nuevo ciclo)"}
                  <span className="muted"> · {dateTime(e.created_at)}</span>
                </div>
              ))
            )}
          </Section>

          <Section title="Plantillas enviadas">
            {templates.length === 0 ? (
              <span className="muted">Ninguna.</span>
            ) : (
              templates.map((t) => (
                <div key={t.id} style={{ fontSize: 12.5, marginBottom: 4 }}>
                  {t.template_name} <Badge>{t.status ?? "—"}</Badge> <span className="muted">· {dateTime(t.created_at)}</span>
                </div>
              ))
            )}
          </Section>

          <Section title="Eventos de conversión">
            {metaEvents.length === 0 ? (
              <span className="muted">Ninguno.</span>
            ) : (
              metaEvents.map((e) => (
                <div key={e.id} style={{ fontSize: 12.5, marginBottom: 4 }}>
                  <strong>{e.event_name}</strong>{" "}
                  <Badge tone={e.status === "enviado" ? "good" : e.status === "error" ? "bad" : "warn"}>{e.status}</Badge>
                  {e.value != null && ` ${money(e.value)} ${e.currency ?? ""}`}
                  <span className="muted"> · {dateTime(e.sent_at ?? e.created_at)}</span>
                </div>
              ))
            )}
          </Section>

          <Section title="Datos del contacto">
            <Field label="Nombre">
              <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
            </Field>
            <Field label="Email">
              <input className="input" value={email} onChange={(e) => setEmail(e.target.value)} />
            </Field>
            <label className="check" style={{ marginBottom: 10 }}>
              <input type="checkbox" checked={optOut} onChange={(e) => setOptOut(e.target.checked)} />
              No enviar plantillas de marketing
            </label>
            <div className="row">
              <Button variant="primary" size="sm" onClick={saveContact}>
                Guardar
              </Button>
              {saved && <span style={{ color: "var(--good)", fontSize: 12 }}>Guardado</span>}
            </div>
          </Section>
        </div>
      )}
    </aside>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3 className="section-title">{title}</h3>
      {children}
    </section>
  );
}

function Stat({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="stat">
      <div className="stat__label">{label}</div>
      <div className="stat__value">{value}</div>
    </div>
  );
}
