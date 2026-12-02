import { useEffect, useState } from "react";
import { supabase } from "../lib/supabase";
import type { TemplateComponent, WhatsAppTemplate } from "../lib/types";
import {
  Badge,
  Button,
  DataTable,
  Field,
  Modal,
  PageHeader,
  SearchInput,
  Select,
  callFunction,
  dateTime,
  type Column,
  type Tone,
} from "../ui/kit";

export const STATUS_LABEL: Record<string, { label: string; tone: Tone }> = {
  APPROVED: { label: "Aprobada", tone: "good" },
  PENDING: { label: "En revisión", tone: "warn" },
  IN_APPEAL: { label: "En apelación", tone: "warn" },
  REJECTED: { label: "Rechazada", tone: "bad" },
  PAUSED: { label: "Pausada", tone: "bad" },
  DISABLED: { label: "Deshabilitada", tone: "bad" },
  FLAGGED: { label: "Marcada", tone: "warn" },
};

const QUALITY: Record<string, Tone> = { GREEN: "good", YELLOW: "warn", RED: "bad" };

export function TemplateStatus({ status }: { status: string }) {
  const s = STATUS_LABEL[status] ?? { label: status, tone: "neutral" as Tone };
  return <Badge tone={s.tone}>{s.label}</Badge>;
}

export function useTemplates() {
  const [templates, setTemplates] = useState<WhatsAppTemplate[]>([]);
  useEffect(() => {
    async function load() {
      const { data } = await supabase.from("whatsapp_templates").select("*").order("updated_at", { ascending: false });
      setTemplates((data as WhatsAppTemplate[]) ?? []);
    }
    load();
    const channel = supabase
      .channel(`templates-${Math.random()}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "whatsapp_templates" }, load)
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, []);
  return templates;
}

export function bodyText(t: Pick<WhatsAppTemplate, "components">) {
  return t.components.find((c) => c.type === "BODY")?.text ?? "";
}

export function countVars(text: string) {
  const nums = (text.match(/\{\{(\d+)\}\}/g) ?? []).map((m) => Number(m.replace(/\D/g, "")));
  return nums.length ? Math.max(...nums) : 0;
}

export function WhatsAppPreview({ components, values }: { components: TemplateComponent[]; values?: string[] }) {
  const fill = (text = "") =>
    text.replace(/\{\{(\d+)\}\}/g, (m, n) => (values?.[Number(n) - 1] ? values[Number(n) - 1] : m));
  const header = components.find((c) => c.type === "HEADER");
  const body = components.find((c) => c.type === "BODY");
  const footer = components.find((c) => c.type === "FOOTER");
  const buttons = components.find((c) => c.type === "BUTTONS")?.buttons ?? [];
  return (
    <div className="wa-preview">
      <div className="wa-bubble">
        {header?.text && <div style={{ fontWeight: 700, marginBottom: 4 }}>{header.text}</div>}
        {fill(body?.text) || <span className="muted">El cuerpo del mensaje aparecerá aquí…</span>}
        {footer?.text && <div className="wa-bubble__footer">{footer.text}</div>}
        {buttons.map((b, i) => (
          <div key={i} className="wa-bubble__btn">
            {b.text}
          </div>
        ))}
      </div>
    </div>
  );
}

// ---------- Editor de nueva plantilla (reutilizado desde Automatizaciones) ----------
export function TemplateEditorModal({ onClose, onCreated }: { onClose: () => void; onCreated?: (name: string) => void }) {
  const [name, setName] = useState("");
  const [category, setCategory] = useState<"UTILITY" | "MARKETING">("UTILITY");
  const [language, setLanguage] = useState("es");
  const [headerText, setHeaderText] = useState("");
  const [body, setBody] = useState("");
  const [footerText, setFooterText] = useState("");
  const [examples, setExamples] = useState<string[]>([]);
  const [quickReplies, setQuickReplies] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const vars = countVars(body);
  const buttons = quickReplies
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 3)
    .map((text) => ({ type: "QUICK_REPLY", text }));

  const components: TemplateComponent[] = [
    ...(headerText ? [{ type: "HEADER" as const, format: "TEXT", text: headerText }] : []),
    { type: "BODY", text: body },
    ...(footerText ? [{ type: "FOOTER" as const, text: footerText }] : []),
    ...(buttons.length ? [{ type: "BUTTONS" as const, buttons }] : []),
  ];

  function insertVar() {
    setBody((b) => `${b}{{${vars + 1}}}`);
  }

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const res = await callFunction<{ name: string }>("templates", {
        action: "create",
        payload: {
          name,
          category,
          language,
          headerText: headerText || undefined,
          bodyText: body,
          footerText: footerText || undefined,
          bodyExamples: examples.slice(0, vars),
          buttons,
        },
      });
      onCreated?.(res.name);
      onClose();
    } catch (err) {
      setError(String(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      title="Nueva plantilla"
      subtitle="Se envía a Meta para revisión. Suele aprobarse en minutos; las de marketing pueden tardar más."
      onClose={onClose}
      wide
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancelar
          </Button>
          <Button variant="primary" icon="send" disabled={saving || !name || !body} onClick={save}>
            {saving ? "Enviando…" : "Enviar a revisión"}
          </Button>
        </>
      }
    >
      {error && <div className="alert alert--bad">{error}</div>}
      <div className="grid-2">
        <div>
          <Field label="Nombre" hint="Minúsculas y guiones bajos, ej. recordatorio_pago">
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <div className="grid-2">
            <Field label="Categoría" hint={category === "MARKETING" ? "Promociones; requiere opt-in" : "Avisos de un pedido"}>
              <Select
                value={category}
                onChange={setCategory}
                options={[
                  { value: "UTILITY", label: "Utilidad" },
                  { value: "MARKETING", label: "Marketing" },
                ]}
              />
            </Field>
            <Field label="Idioma">
              <Select
                value={language}
                onChange={setLanguage}
                options={[
                  { value: "es", label: "Español" },
                  { value: "es_EC", label: "Español (Ecuador)" },
                  { value: "en_US", label: "Inglés (EE. UU.)" },
                ]}
              />
            </Field>
          </div>
          <Field label="Encabezado (opcional)">
            <input className="input" value={headerText} onChange={(e) => setHeaderText(e.target.value)} />
          </Field>
          <Field label="Cuerpo" hint="Usa {{1}}, {{2}}… para datos variables (nombre, código de pedido…).">
            <textarea className="textarea" value={body} onChange={(e) => setBody(e.target.value)} />
          </Field>
          <Button size="sm" icon="plus" onClick={insertVar}>
            Insertar variable {`{{${vars + 1}}}`}
          </Button>
          {vars > 0 && (
            <div style={{ marginTop: 12 }}>
              <div className="field__label" style={{ marginBottom: 6 }}>
                Ejemplos para Meta (obligatorios)
              </div>
              {Array.from({ length: vars }, (_, i) => (
                <input
                  key={i}
                  className="input"
                  style={{ width: "100%", marginBottom: 6 }}
                  placeholder={`Ejemplo para {{${i + 1}}}`}
                  value={examples[i] ?? ""}
                  onChange={(e) => {
                    const next = [...examples];
                    next[i] = e.target.value;
                    setExamples(next);
                  }}
                />
              ))}
            </div>
          )}
          <div style={{ marginTop: 12 }}>
            <Field label="Pie (opcional)">
              <input className="input" value={footerText} onChange={(e) => setFooterText(e.target.value)} />
            </Field>
            <Field label="Botones de respuesta rápida (opcional)" hint="Separados por coma, máximo 3.">
              <input className="input" value={quickReplies} onChange={(e) => setQuickReplies(e.target.value)} />
            </Field>
          </div>
        </div>
        <div>
          <div className="field__label" style={{ marginBottom: 6 }}>
            Vista previa
          </div>
          <WhatsAppPreview components={components} values={examples} />
        </div>
      </div>
    </Modal>
  );
}

// ---------- Pantalla ----------
type StatusFilter = "all" | "APPROVED" | "PENDING" | "REJECTED";
type CategoryFilter = "all" | "UTILITY" | "MARKETING";

export default function TemplatesView() {
  const templates = useTemplates();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [category, setCategory] = useState<CategoryFilter>("all");
  const [creating, setCreating] = useState(false);
  const [viewing, setViewing] = useState<WhatsAppTemplate | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [message, setMessage] = useState<{ tone: "good" | "bad"; text: string } | null>(null);

  async function sync() {
    setSyncing(true);
    setMessage(null);
    try {
      const res = await callFunction<{ count: number }>("templates", { action: "sync" });
      setMessage({ tone: "good", text: `Sincronizadas ${res.count} plantillas desde Meta.` });
    } catch (err) {
      setMessage({ tone: "bad", text: String(err) });
    } finally {
      setSyncing(false);
    }
  }

  async function remove(t: WhatsAppTemplate) {
    try {
      await callFunction("templates", { action: "delete", payload: { id: t.id } });
      setViewing(null);
      setMessage({ tone: "good", text: `Plantilla ${t.name} eliminada.` });
    } catch (err) {
      setMessage({ tone: "bad", text: String(err) });
    }
  }

  const rows = templates.filter(
    (t) =>
      (status === "all" || t.status === status || (status === "PENDING" && t.status === "IN_APPEAL")) &&
      (category === "all" || t.category === category),
  );

  const columns: Column<WhatsAppTemplate>[] = [
    {
      key: "name",
      header: "Plantilla",
      sortValue: (t) => t.name,
      render: (t) => (
        <>
          <button className="link" onClick={() => setViewing(t)}>
            {t.name}
          </button>
          <span className="sub" style={{ maxWidth: 420, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {bodyText(t)}
          </span>
        </>
      ),
    },
    {
      key: "category",
      header: "Categoría",
      sortValue: (t) => t.category,
      render: (t) => <Badge tone={t.category === "MARKETING" ? "info" : "neutral"}>{t.category === "MARKETING" ? "Marketing" : "Utilidad"}</Badge>,
    },
    { key: "language", header: "Idioma", sortValue: (t) => t.language, render: (t) => t.language },
    {
      key: "status",
      header: "Estado",
      sortValue: (t) => t.status,
      render: (t) => (
        <>
          <TemplateStatus status={t.status} />
          {t.rejected_reason && <span className="sub">{t.rejected_reason}</span>}
        </>
      ),
    },
    {
      key: "quality",
      header: "Calidad",
      sortValue: (t) => t.quality_score,
      render: (t) =>
        t.quality_score && t.quality_score !== "UNKNOWN" ? (
          <Badge tone={QUALITY[t.quality_score] ?? "neutral"}>{t.quality_score}</Badge>
        ) : (
          <span className="muted">—</span>
        ),
    },
    { key: "updated", header: "Actualizada", sortValue: (t) => t.updated_at, render: (t) => dateTime(t.updated_at) },
  ];

  return (
    <div className="page">
      <PageHeader
        title="Plantillas de WhatsApp"
        description="Mensajes preaprobados por Meta. Son la única forma de escribirle a un cliente pasadas 24 h de su último mensaje."
        metrics={[
          { label: "Total", value: templates.length },
          { label: "Aprobadas", value: templates.filter((t) => t.status === "APPROVED").length, tone: "good" },
          { label: "En revisión", value: templates.filter((t) => t.status === "PENDING").length },
          { label: "Rechazadas", value: templates.filter((t) => t.status === "REJECTED").length, tone: "bad" },
        ]}
      />

      <div className="toolbar">
        <Select
          value={status}
          onChange={setStatus}
          options={[
            { value: "all", label: "Todos los estados" },
            { value: "APPROVED", label: "Aprobadas" },
            { value: "PENDING", label: "En revisión" },
            { value: "REJECTED", label: "Rechazadas" },
          ]}
        />
        <Select
          value={category}
          onChange={setCategory}
          options={[
            { value: "all", label: "Todas las categorías" },
            { value: "UTILITY", label: "Utilidad" },
            { value: "MARKETING", label: "Marketing" },
          ]}
        />
        <div className="toolbar__spacer" />
        <Button icon="refresh" onClick={sync} disabled={syncing}>
          {syncing ? "Sincronizando…" : "Sincronizar con Meta"}
        </Button>
        <Button variant="primary" icon="plus" onClick={() => setCreating(true)}>
          Nueva plantilla
        </Button>
      </div>

      {message && <div className={`alert alert--${message.tone}`}>{message.text}</div>}

      <div className="card">
        <div className="card__header">
          <SearchInput value={search} onChange={setSearch} />
          <span className="muted">{rows.length} plantillas</span>
        </div>
        <DataTable
          rows={rows}
          columns={columns}
          rowKey={(t) => t.id}
          search={search}
          searchText={(t) => `${t.name} ${bodyText(t)}`}
          defaultSort={{ key: "updated", dir: "desc" }}
          emptyText="No hay plantillas. Sincroniza con Meta o crea una nueva."
        />
      </div>

      {creating && <TemplateEditorModal onClose={() => setCreating(false)} />}
      {viewing && (
        <Modal
          title={viewing.name}
          subtitle={
            <span className="row">
              <TemplateStatus status={viewing.status} /> {viewing.language} · {viewing.category}
            </span>
          }
          onClose={() => setViewing(null)}
          footer={
            <>
              <Button variant="danger" icon="trash" onClick={() => remove(viewing)}>
                Eliminar en Meta
              </Button>
              <Button onClick={() => setViewing(null)}>Cerrar</Button>
            </>
          }
        >
          {viewing.rejected_reason && <div className="alert alert--bad">Motivo de rechazo: {viewing.rejected_reason}</div>}
          <WhatsAppPreview components={viewing.components} />
          <p className="muted" style={{ marginTop: 12 }}>
            Meta no permite editar el contenido de una plantilla aprobada sin volver a revisarla; para cambiarla, crea una nueva.
          </p>
        </Modal>
      )}
    </div>
  );
}
