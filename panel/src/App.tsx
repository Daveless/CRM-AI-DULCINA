import { useEffect, useRef, useState } from "react";
import KanbanBoard from "./components/KanbanBoard";
import ChatView from "./components/ChatView";
import OrdersBoard from "./components/OrdersBoard";
import ConfigView from "./components/ConfigView";
import TemplatesView from "./components/TemplatesView";
import AutomationsView from "./components/AutomationsView";
import AdsView from "./components/AdsView";
import EventsView from "./components/EventsView";
import UsageView from "./components/UsageView";
import RequirementsNotice, { type Section } from "./components/RequirementsNotice";
import type { PanelUser } from "./components/AuthGate";
import { supabase } from "./lib/supabase";
import type { Conversation } from "./lib/types";
import { FUNNEL_VIEWS, type FunnelView } from "./lib/views";
import { needsAttention } from "./lib/attention";
import { playAlert, unlockAudio } from "./lib/alert";
import { Icon, PageHeader, money, type IconName } from "./ui/kit";

type Tab = Section;

const NAV: { group: string; items: { key: Tab; label: string; icon: IconName }[] }[] = [
  {
    group: "Ventas",
    items: [
      { key: "funnel", label: "Embudo", icon: "funnel" },
      { key: "chats", label: "Chats", icon: "chat" },
      { key: "orders", label: "Pedidos", icon: "box" },
    ],
  },
  {
    group: "Marketing",
    items: [
      { key: "ads", label: "Anuncios", icon: "megaphone" },
      { key: "automations", label: "Automatizaciones", icon: "bolt" },
      { key: "templates", label: "Plantillas", icon: "template" },
      { key: "events", label: "Eventos de conversión", icon: "target" },
    ],
  },
  {
    group: "Sistema",
    items: [
      { key: "usage", label: "Límites de uso", icon: "gauge" },
      { key: "config", label: "Configuración", icon: "settings" },
    ],
  },
];

export default function App({ user }: { user: PanelUser }) {
  const [tab, setTab] = useState<Tab>("funnel");
  const [funnelView, setFunnelView] = useState<FunnelView>("abiertos");
  const [collapsed, setCollapsed] = useState(false);
  const [selectedConversation, setSelectedConversation] = useState<string | null>(null);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [orderTotals, setOrderTotals] = useState<Record<string, number>>({});
  const [pendingEvents, setPendingEvents] = useState(0);

  // Datos livianos para los contadores del sidebar.
  useEffect(() => {
    async function load() {
      const { data } = await supabase.from("conversations").select("*");
      const convs = (data as Conversation[]) ?? [];
      setConversations(convs);
      const orderIds = convs.map((c) => c.draft_order_id).filter((id): id is string => !!id);
      if (orderIds.length) {
        const { data: orders } = await supabase.from("orders").select("id, total").in("id", orderIds);
        const map: Record<string, number> = {};
        for (const o of orders ?? []) map[o.id] = Number(o.total);
        setOrderTotals(map);
      }
      const { count } = await supabase
        .from("meta_events")
        .select("id", { count: "exact", head: true })
        .eq("status", "pendiente_datos");
      setPendingEvents(count ?? 0);
    }
    load();
    const channel = supabase
      .channel("sidebar-counters")
      .on("postgres_changes", { event: "*", schema: "public", table: "conversations" }, load)
      .on("postgres_changes", { event: "*", schema: "public", table: "meta_events" }, load)
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, []);

  const amountOf = (c: Conversation) => (c.draft_order_id ? orderTotals[c.draft_order_id] ?? 0 : 0);

  const viewStats = Object.fromEntries(
    FUNNEL_VIEWS.map((v) => {
      const list = conversations.filter(v.filter);
      return [v.key, { count: list.length, amount: list.reduce((s, c) => s + amountOf(c), 0) }];
    }),
  ) as Record<FunnelView, { count: number; amount: number }>;

  const unread = conversations.reduce((s, c) => s + (c.unread_count > 0 ? 1 : 0), 0);
  // Chats que esperan a una persona (pidió una persona, reclamo, retraso...).
  // Si hay, el contador de "Chats" los muestra en rojo en lugar de los no leídos.
  const waiting = conversations.filter(needsAttention);
  const counts: Partial<Record<Tab, number>> = { chats: waiting.length || unread, events: pendingEvents };
  const waitingKey = waiting.map((c) => c.id).sort().join(",");

  // Aviso cuando entra un chat nuevo que espera a una persona: título de la
  // pestaña y un sonido corto. El navegador solo deja sonar audio después de
  // que la persona hizo clic o tecleó en la página una vez.
  useEffect(() => unlockAudio(), []);
  const previousWaiting = useRef<Set<string> | null>(null);
  useEffect(() => {
    const ids = new Set(waitingKey ? waitingKey.split(",") : []);
    const prev = previousWaiting.current;
    if (prev && [...ids].some((id) => !prev.has(id))) playAlert();
    previousWaiting.current = ids;
    document.title = ids.size ? `(${ids.size}) Por atender · Dulcina CRM` : "Dulcina CRM";
  }, [waitingKey]);

  const activeView = FUNNEL_VIEWS.find((v) => v.key === funnelView)!;
  const viewList = conversations.filter(activeView.filter);
  const viewAmount = viewStats[funnelView]?.amount ?? 0;

  function openChat(id: string) {
    setSelectedConversation(id);
    setTab("chats");
  }

  return (
    <div className="app">
      <aside className={`sidebar${collapsed ? " sidebar--collapsed" : ""}`}>
        <div className="sidebar__brand">
          <span className="sidebar__logo">
            <Icon name="flower" size={16} />
          </span>
          {!collapsed && <span>Dulcina CRM</span>}
        </div>
        <nav className="sidebar__nav">
          {NAV.map((g) => (
            <div key={g.group}>
              <div className="sidebar__group-title">{g.group}</div>
              {g.items.map((item) => (
                <div key={item.key}>
                  <button
                    className={`nav-item${tab === item.key ? " nav-item--active" : ""}`}
                    onClick={() => setTab(item.key)}
                    title={collapsed ? item.label : undefined}
                  >
                    <Icon name={item.icon} size={17} />
                    <span className="nav-item__label">{item.label}</span>
                    {!!counts[item.key] && (
                      <span
                        className="nav-item__count"
                        style={item.key === "chats" && waiting.length ? { background: "#dc2626", color: "#fff" } : undefined}
                      >
                        {counts[item.key]}
                      </span>
                    )}
                  </button>
                  {item.key === "funnel" && tab === "funnel" && (
                    <div className="subnav">
                      {FUNNEL_VIEWS.map((v) => (
                        <button
                          key={v.key}
                          className={`subnav-item${funnelView === v.key ? " subnav-item--active" : ""}`}
                          onClick={() => setFunnelView(v.key)}
                        >
                          <span>{v.label}</span>
                          <span className="subnav-item__meta">
                            {viewStats[v.key]?.count ?? 0}
                            <br />
                            {money(viewStats[v.key]?.amount)}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          ))}
        </nav>
        <div className="sidebar__footer">
          <div className="sidebar__user" title={user.email}>
            {user.email}
            {user.preview && !collapsed && (
              <span className="badge badge--warn" style={{ marginLeft: 6 }}>
                Vista previa
              </span>
            )}
          </div>
          <button className="nav-item" onClick={user.signOut} title={collapsed ? "Cerrar sesión" : undefined}>
            <Icon name="logout" size={17} />
            <span className="nav-item__label">Cerrar sesión</span>
          </button>
          <button className="nav-item" onClick={() => setCollapsed((c) => !c)} title={collapsed ? "Expandir" : "Colapsar"}>
            <Icon name={collapsed ? "expand" : "collapse"} size={17} />
            <span className="nav-item__label">Colapsar menú</span>
          </button>
        </div>
      </aside>

      <main className="app-main">
        <RequirementsNotice section={tab} preview={user.preview} />
        {tab === "funnel" && (
          <div className="page">
            <PageHeader
              title={`Embudo · ${activeView.label}`}
              description={activeView.description}
              metrics={[
                { label: "Tratos", value: viewList.length },
                { label: "Valor total", value: money(viewAmount) },
                { label: "Promedio por trato", value: money(viewList.length ? viewAmount / viewList.length : 0) },
              ]}
            />
            <div style={{ margin: "0 -1rem" }}>
              <KanbanBoard onOpenChat={openChat} filter={activeView.filter} />
            </div>
          </div>
        )}
        {tab === "chats" && (
          <div className="page page--flush">
            <ChatView selectedId={selectedConversation} onSelect={setSelectedConversation} />
          </div>
        )}
        {tab === "orders" && (
          <div className="page page--flush">
            <OrdersBoard />
          </div>
        )}
        {tab === "ads" && <AdsView onOpenChat={openChat} />}
        {tab === "automations" && <AutomationsView />}
        {tab === "templates" && <TemplatesView />}
        {tab === "events" && <EventsView onOpenChat={openChat} />}
        {tab === "usage" && <UsageView />}
        {tab === "config" && (
          <div className="page page--flush">
            <ConfigView />
          </div>
        )}
      </main>
    </div>
  );
}
